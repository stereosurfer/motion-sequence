// A separate aumu. No camera, sockets, UI or allocations in the audio callback.
#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstring>
#include <mutex>
#include <vector>

namespace {
constexpr UInt32 cap=8192;
using ID=AudioUnitPropertyID;
using Scope=AudioUnitScope;
using Element=AudioUnitElement;
constexpr OSStatus invalid=kAudioUnitErr_InvalidPropertyValue;
struct Key {
    AudioComponentPlugInInterface api{};
    AudioComponentInstance compInst = nullptr;
    double rate=48000,phase=0,gain=0,target=0,attack=0,release=0;
    UInt32 limit=4096,ttl=0;
    std::atomic<bool> ready{false};
    struct Change {UInt32 delay;UInt32 value;};
    std::array<Change,256> pending{},inbox{};
    UInt32 count=0;
    std::atomic<UInt32> read{0},write{0};
    std::atomic<bool> silence{false};
    std::atomic_flag writer=ATOMIC_FLAG_INIT;
    float storage[2][cap]{};
    AUPreset curPreset{-1, CFSTR("Default")};
    struct PropListener { ID propId; AudioUnitPropertyListenerProc proc; void *userData; };
    std::mutex listenerMu;
    std::vector<PropListener> listeners;
    ~Key() { if (curPreset.presetName) CFRelease(curPreset.presetName); }
    static OSStatus addPropListener(Key *k, ID propId, AudioUnitPropertyListenerProc proc, void *userData) {
        if (!k || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(k->listenerMu);
        k->listeners.push_back({propId, proc, userData});
        return noErr;
    }
    static OSStatus remPropListener(Key *k, ID propId, AudioUnitPropertyListenerProc proc) {
        if (!k || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(k->listenerMu);
        k->listeners.erase(std::remove_if(k->listeners.begin(), k->listeners.end(),
            [&](const PropListener &l) { return l.propId == propId && l.proc == proc; }), k->listeners.end());
        return noErr;
    }
    static OSStatus remPropListenerUD(Key *k, ID propId, AudioUnitPropertyListenerProc proc, void *userData) {
        if (!k || !proc) return paramErr;
        std::lock_guard<std::mutex> lk(k->listenerMu);
        k->listeners.erase(std::remove_if(k->listeners.begin(), k->listeners.end(),
            [&](const PropListener &l) { return l.propId == propId && l.proc == proc && l.userData == userData; }), k->listeners.end());
        return noErr;
    }
    void firePropListeners(ID propId, Scope scope, Element el) {
        if (!compInst) return;
        std::vector<PropListener> snap;
        {
            std::lock_guard<std::mutex> lk(listenerMu);
            for (const auto &l : listeners) if (l.propId == propId) snap.push_back(l);
        }
        for (const auto &l : snap) if (l.proc) l.proc(l.userData, compInst, propId, scope, el);
    }

    static OSStatus reset(Key *k,Scope,Element) {
        k->phase=k->gain=k->target=0;k->ttl=k->count=0;k->read.store(k->write.load());
        k->silence=false;return noErr;
    }
    static OSStatus init(Key *k){
        k->attack=-std::expm1(-1/(.003*k->rate));k->release=-std::expm1(-1/(.022*k->rate));
        reset(k,0,0);k->ready.store(true,std::memory_order_release);return noErr;
    }
    static OSStatus uninit(Key *k){k->ready.store(false,std::memory_order_release);return reset(k,0,0);}
    static OSStatus midi(Key *k,UInt32 status,UInt32 cc,UInt32 value,UInt32 offset){
        if((status&240)!=176)return noErr;
        if(cc==120||cc==123){k->silence=true;return noErr;}
        if(cc!=20)return noErr;
        if(value>127||offset>cap)return kAudioUnitErr_InvalidParameter;
        if(k->writer.test_and_set()){k->silence=true;return kAudioUnitErr_CannotDoInCurrentContext;}
        const UInt32 end=k->write.load();
        const bool full=end-k->read.load()>=k->inbox.size();
        if(full)k->silence=true;
        else {k->inbox[end%k->inbox.size()]={offset,value};k->write.store(end+1);}
        k->writer.clear();
        return full?kAudioUnitErr_CannotDoInCurrentContext:noErr;
    }
    static OSStatus render(Key *k,AudioUnitRenderActionFlags *flags,const AudioTimeStamp*,UInt32 bus,UInt32 n,AudioBufferList *io){
        if(!k->ready.load(std::memory_order_acquire))return kAudioUnitErr_Uninitialized;
        if(bus)return kAudioUnitErr_InvalidElement;
        if(n>k->limit)return kAudioUnitErr_TooManyFramesToProcess;
        if(!io||io->mNumberBuffers!=2)return kAudioUnitErr_FormatNotSupported;
        for(int c=0;c<2;c++){
            AudioBuffer &b=io->mBuffers[c];
            if(b.mNumberChannels!=1||(b.mData&&b.mDataByteSize<n*sizeof(float)))return invalid;
            if(!b.mData)b.mData=k->storage[c];
            b.mDataByteSize=n*sizeof(float);
        }
        auto left=static_cast<float*>(io->mBuffers[0].mData),right=static_cast<float*>(io->mBuffers[1].mData);
        const UInt32 end=k->write.load();
        auto cursor=k->read.load();
        if(k->silence.exchange(false)||end-cursor>k->pending.size()-k->count) {
            k->count=0;k->target=0;k->ttl=0;
        } else while(cursor!=end){
            const Change e=k->inbox[cursor++%k->inbox.size()];
            UInt32 j=k->count++;
            while(j&&k->pending[j-1].delay>e.delay){k->pending[j]=k->pending[j-1];--j;}
            k->pending[j]=e;
        }
        k->read.store(end);
        UInt32 j=0;bool silent=true;
        for(UInt32 i=0;i<n;i++){
            while(j<k->count&&k->pending[j].delay<=i){
                k->target=k->pending[j++].value/127.;k->ttl=UInt32(.35*k->rate);
            }
            if(!k->ttl)k->target=0;
            else --k->ttl;
            k->gain+=(k->target-k->gain)*(k->target>k->gain?k->attack:k->release);
            if(k->gain<1e-7)k->gain=0;
            left[i]=right[i]=float(.25*k->gain*std::sin(k->phase));
            if(k->gain>0)silent=false;
            k->phase+=2*M_PI*173/k->rate;if(k->phase>=2*M_PI)k->phase-=2*M_PI;
        }
        k->count-=j;
        for(UInt32 i=0;i<k->count;i++){
            k->pending[i]=k->pending[i+j];k->pending[i].delay-=n;
        }
        if(flags){if(silent)*flags|=kAudioUnitRenderAction_OutputIsSilence;else *flags&=~kAudioUnitRenderAction_OutputIsSilence;}
        return noErr;
    }
    static OSStatus info(Key*,ID propId,Scope scope,Element el,UInt32 *size,Boolean *writable){
        UInt32 n=0;bool w=false;
        if(el)return kAudioUnitErr_InvalidElement;
        switch(propId){
            case kAudioUnitProperty_StreamFormat:
                if(scope!=kAudioUnitScope_Output)return kAudioUnitErr_InvalidScope;
                n=sizeof(AudioStreamBasicDescription);w=true;break;
            case kAudioUnitProperty_SampleRate:
                if(scope!=kAudioUnitScope_Global&&scope!=kAudioUnitScope_Output)return kAudioUnitErr_InvalidScope;
                n=sizeof(double);w=true;break;
            case kAudioUnitProperty_ParameterList:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                break;
            case kAudioUnitProperty_ElementCount:
                if(scope!=kAudioUnitScope_Global&&scope!=kAudioUnitScope_Input&&scope!=kAudioUnitScope_Output)return kAudioUnitErr_InvalidScope;
                n=4;break;
            case kMusicDeviceProperty_InstrumentCount:
            case kAudioUnitProperty_SupportedNumChannels:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                n=(propId==kAudioUnitProperty_SupportedNumChannels)?sizeof(AUChannelInfo):4;break;
            case kAudioUnitProperty_MaximumFramesPerSlice:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                n=4;w=true;break;
            case kAudioUnitProperty_Latency:
            case kAudioUnitProperty_TailTime:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                n=sizeof(double);break;
            case kAudioUnitProperty_ClassInfo:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                n=sizeof(CFPropertyListRef);w=true;break;
            case kAudioUnitProperty_PresentPreset:
                if(scope!=kAudioUnitScope_Global)return kAudioUnitErr_InvalidScope;
                n=sizeof(AUPreset);w=true;break;
            default:return kAudioUnitErr_InvalidProperty;
        }
        if(size)*size=n;if(writable)*writable=w;return noErr;
    }
    static OSStatus get(Key *k,ID propId,Scope scope,Element el,void *data,UInt32 *size){
        UInt32 n=0;
        OSStatus s=info(k,propId,scope,el,&n,nullptr);
        if(s)return s;
        if(!size||*size<n||(!data&&n))return invalid;
        *size=n;
        auto put=[&](auto x){memcpy(data,&x,sizeof(x));};
        switch(propId){
            case kAudioUnitProperty_StreamFormat:put(AudioStreamBasicDescription{k->rate,kAudioFormatLinearPCM,
                kAudioFormatFlagsNativeFloatPacked|kAudioFormatFlagIsNonInterleaved,4,1,4,2,32,0});break;
            case kAudioUnitProperty_SampleRate:put(k->rate);break;
            case kAudioUnitProperty_ElementCount:put(UInt32(scope==kAudioUnitScope_Input?0:1));break;
            case kMusicDeviceProperty_InstrumentCount:put(UInt32(1));break;
            case kAudioUnitProperty_MaximumFramesPerSlice:put(k->limit);break;
            case kAudioUnitProperty_Latency:put(0.);break;
            case kAudioUnitProperty_TailTime:put(.71);break;
            case kAudioUnitProperty_SupportedNumChannels:put(AUChannelInfo{0,2});break;
            case kAudioUnitProperty_ClassInfo:{
                NSString *pname = k->curPreset.presetName ? (__bridge NSString *)k->curPreset.presetName : @"Default";
                CFPropertyListRef state=CFBridgingRetain(@{@"version":@0,@"type":@(UInt32('aumu')),@"subtype":@(UInt32('MsKy')),
                       @"manufacturer":@(UInt32('MoSq')),@"name":pname,@"preset-number":@(k->curPreset.presetNumber)});
                put(state);break;
            }
            case kAudioUnitProperty_PresentPreset:{
                AUPreset p = k->curPreset;
                if (p.presetName) CFRetain(p.presetName);
                put(p);break;
            }
        }
        return noErr;
    }
    static OSStatus set(Key *k,ID propId,Scope scope,Element el,const void *data,UInt32 size){
        UInt32 n=0;Boolean w=false;auto s=info(k,propId,scope,el,&n,&w);
        if(s)return s;if(!w)return kAudioUnitErr_PropertyNotWritable;
        if(size!=n||!data)return invalid;
        if(propId==kAudioUnitProperty_PresentPreset){
            AUPreset p{}; memcpy(&p, data, sizeof(p));
            CFStringRef retained = p.presetName ? static_cast<CFStringRef>(CFRetain(p.presetName)) : nullptr;
            if (k->curPreset.presetName) CFRelease(k->curPreset.presetName);
            k->curPreset.presetNumber = p.presetNumber;
            k->curPreset.presetName = retained;
            k->firePropListeners(kAudioUnitProperty_PresentPreset, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if(propId==kAudioUnitProperty_ClassInfo){
            CFPropertyListRef plist=nullptr; memcpy(&plist,data,sizeof(plist));
            ::id obj=(__bridge ::id)plist;
            if(![obj isKindOfClass:NSDictionary.class])return invalid;
            NSDictionary *d=static_cast<NSDictionary*>(obj);
            if([d[@"name"] isKindOfClass:NSString.class]){
                CFStringRef retained = static_cast<CFStringRef>(CFBridgingRetain(d[@"name"]));
                if(k->curPreset.presetName) CFRelease(k->curPreset.presetName);
                k->curPreset.presetName = retained;
            }
            if([d[@"preset-number"] isKindOfClass:NSNumber.class]) k->curPreset.presetNumber=[d[@"preset-number"] intValue];
            k->firePropListeners(kAudioUnitProperty_PresentPreset, kAudioUnitScope_Global, 0);
            k->firePropListeners(kAudioUnitProperty_ClassInfo, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if(k->ready.load(std::memory_order_acquire))return kAudioUnitErr_Initialized;
        if(propId==kAudioUnitProperty_MaximumFramesPerSlice){
            UInt32 v;memcpy(&v,data,4);if(!v||v>cap)return invalid;k->limit=v;
            k->firePropListeners(kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0);
            return noErr;
        }
        if(propId==kAudioUnitProperty_StreamFormat){
            AudioStreamBasicDescription fmt;memcpy(&fmt,data,sizeof(fmt));
            if(fmt.mFormatID!=kAudioFormatLinearPCM||fmt.mChannelsPerFrame!=2||
               fmt.mFormatFlags!=(kAudioFormatFlagsNativeFloatPacked|kAudioFormatFlagIsNonInterleaved)||
               fmt.mBytesPerFrame!=4||fmt.mBitsPerChannel!=32||fmt.mBytesPerPacket!=4||fmt.mFramesPerPacket!=1)
                return kAudioUnitErr_FormatNotSupported;
            if(!(fmt.mSampleRate>=8000&&fmt.mSampleRate<=384000))return kAudioUnitErr_FormatNotSupported;
            k->rate=fmt.mSampleRate;
            k->firePropListeners(kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 0);
            return noErr;
        }
        double r;memcpy(&r,data,sizeof(r));
        if(!(r>=8000&&r<=384000))return kAudioUnitErr_FormatNotSupported;
        k->rate=r;
        k->firePropListeners(kAudioUnitProperty_SampleRate, scope, 0);
        return noErr;
    }
    static OSStatus open(void *self, AudioComponentInstance ci){
        if(self) static_cast<Key*>(self)->compInst = ci;
        return noErr;
    }
    static OSStatus close(void *self){delete static_cast<Key*>(self);return noErr;}
    static AudioComponentMethod lookup(SInt16 code){
#define METHOD(sel,name) case sel##Select:return reinterpret_cast<AudioComponentMethod>(name)
        switch(code){
            METHOD(kAudioUnitInitialize,init);
            METHOD(kAudioUnitUninitialize,uninit);
            METHOD(kAudioUnitReset,reset);
            METHOD(kAudioUnitGetPropertyInfo,info);
            METHOD(kAudioUnitGetProperty,get);
            METHOD(kAudioUnitSetProperty,set);
            METHOD(kAudioUnitAddPropertyListener,addPropListener);
            METHOD(kAudioUnitRemovePropertyListener,remPropListener);
            METHOD(kAudioUnitRemovePropertyListenerWithUserData,remPropListenerUD);
            METHOD(kAudioUnitRender,render);
            METHOD(kMusicDeviceMIDIEvent,midi);
            default:return nullptr;
        }
#undef METHOD
    }
};
}
extern "C" __attribute__((visibility("default"))) void *MotionKeyFactory(const AudioComponentDescription *desc){
    if(!desc)return nullptr;
    auto *k=new Key;
    k->api={Key::open,Key::close,Key::lookup,nullptr};
    return &k->api;
}
