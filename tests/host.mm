#import <AudioToolbox/AudioToolbox.h>
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdio>

static AudioComponentFactoryFunction factory;
static AudioComponentPlugInInterface *create(const AudioComponentDescription *d){return factory(d);}
static void ok(OSStatus s){if(s){fprintf(stderr,"status %d\n",int(s));abort();}}
int main(int argc,char** argv){
    @autoreleasepool {
        assert(argc==3||argc==5);
        auto lib=dlopen(argv[1],RTLD_NOW|RTLD_LOCAL);assert(lib);
        factory=(AudioComponentFactoryFunction)dlsym(lib,"MotionKeyFactory");assert(factory);
        AudioComponentDescription d={'aumu','MsKy','MsQt',0,0};
        auto component=AudioComponentRegister(&d,CFSTR("Motion Sequence: Motion Key local test"),65536,create);
        if(!component){fprintf(stderr,"Cannot create process-local AudioComponent. Run on a macOS host with AudioComponent access.\n");return 2;}
        FILE *out=fopen(argv[2],"wb");assert(out);
        int tested=0;
        for(double rate:{44100.,48000.,96000.,192000.})for(UInt32 n:{64,128,512,1024}){
            AudioUnit u;ok(AudioComponentInstanceNew(component,&u));
            ok(AudioUnitSetProperty(u,kAudioUnitProperty_SampleRate,kAudioUnitScope_Output,0,&rate,sizeof(rate)));
            AudioStreamBasicDescription asbd{};UInt32 len=sizeof(asbd);
            ok(AudioUnitGetProperty(u,kAudioUnitProperty_StreamFormat,kAudioUnitScope_Output,0,&asbd,&len));
            assert(asbd.mSampleRate==rate&&asbd.mChannelsPerFrame==2);
            ok(AudioUnitInitialize(u));
            struct Stereo{UInt32 n;AudioBuffer b[2];} buffer={2,{{1,0,nullptr},{1,0,nullptr}}};
            auto io=(AudioBufferList*)&buffer;
            AudioTimeStamp stamp{};stamp.mFlags=kAudioTimeStampSampleTimeValid;
            double peak=0;
            ok(MusicDeviceMIDIEvent(u,0xB0,21,127,0)); // ignored
            ok(MusicDeviceMIDIEvent(u,0xB2,20,127,n+7));
            for(UInt32 i=0;i<rate;i+=n){
                AudioUnitRenderActionFlags flags=0;stamp.mSampleTime=i;
                ok(AudioUnitRender(u,&flags,&stamp,0,n,io));
                auto l=(float*)buffer.b[0].mData,r=(float*)buffer.b[1].mData;
                for(UInt32 j=0;j<n;j++){
                    assert(std::isfinite(l[j])&&l[j]==r[j]&&fabs(l[j])<=.25);
                    if(i+j<n+7||i+j>rate*.8)assert(l[j]==0);
                    if(i+j==n+7)assert(l[j]!=0);
                    peak=std::max(peak,double(fabs(l[j])));
                }
                if(rate==48000&&n==128)fwrite(l,sizeof(float),n,out);
            }
            assert(peak>.249);
            ok(MusicDeviceMIDIEvent(u,0xB0,20,100,0));ok(AudioUnitReset(u,0,0));
            AudioUnitRenderActionFlags flags=0;stamp.mSampleTime+=n;
            ok(AudioUnitRender(u,&flags,&stamp,0,n,io));assert(flags&kAudioUnitRenderAction_OutputIsSilence);
            ok(AudioUnitUninitialize(u));ok(AudioComponentInstanceDispose(u));++tested;
        }
        if(argc==5){
            FILE *cc=fopen(argv[3],"r"),*wav=fopen(argv[4],"wb");assert(cc&&wav);
            AudioUnit u;ok(AudioComponentInstanceNew(component,&u));ok(AudioUnitInitialize(u));
            UInt32 pos=0,value=0;int read=fscanf(cc,"%u %u",&pos,&value);
            float peak=0;
            for(UInt32 i=0;i<240000;i+=128){
                while(read==2&&pos<i+128){
                    assert(pos>=i);ok(MusicDeviceMIDIEvent(u,0xB0,20,value,pos-i));
                    read=fscanf(cc,"%u %u",&pos,&value);
                }
                struct {UInt32 n;AudioBuffer b[2];} buf={2,{{1,0,nullptr},{1,0,nullptr}}};
                AudioTimeStamp ts{};ts.mSampleTime=i;ts.mFlags=kAudioTimeStampSampleTimeValid;
                AudioUnitRenderActionFlags flags=0;
                ok(AudioUnitRender(u,&flags,&ts,0,128,(AudioBufferList*)&buf));
                auto left=(float*)buf.b[0].mData;
                for(int j=0;j<128;j++){
                    if(i+j<36000||i+j>228000)assert(left[j]==0);
                    peak=std::max(peak,std::abs(left[j]));
                }
                fwrite(left,4,128,wav);
            }
            assert(peak>.1f&&peak<=.25f);
            printf("Score -> CC20 -> AU peak %.6f\n",peak);
            fclose(wav);fclose(cc);ok(AudioUnitUninitialize(u));ok(AudioComponentInstanceDispose(u));
        }
        fclose(out);printf("Motion Key AU • %d/16 renders passed (offset, peak, watchdog, reset)\n",tested);
    }
}
