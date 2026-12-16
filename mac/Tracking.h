// All observations in one frame come from a single sample buffer. Never repeat stale points.
#import <AVFoundation/AVFoundation.h>
#import <Vision/Vision.h>
#include <algorithm>
#include <cmath>

static NSArray *landmark(VNRecognizedPoint *p) {
    if(!p || p.confidence<=0 || !CGRectContainsPoint(CGRectMake(0,0,1,1),p.location))return nil;
    return @[@(1-p.x),@(1-p.y),@(p.confidence)];
}
static NSString *motionHandednessFromChirality(NSInteger chirality) {
    // AVCaptureConnection sets videoMirrored=NO, so Vision inspects the un-mirrored camera image
    // and reports the performer's true anatomical handedness: VNChiralityLeft for their left hand
    // (raw camera-right, mirrored screen-left "L."), VNChiralityRight for their right hand (mirrored
    // screen-right "R."). Because landmarks are mirrored via (1 - p.x) after Vision runs, chirality
    // maps directly to "Left"/"Right" without flipping.
    if (@available(macOS 14.0, *)) {
        if (chirality == VNChiralityLeft) return @"Left";
        if (chirality == VNChiralityRight) return @"Right";
    }
    return nil;
}
static NSString *motionObservationHandedness(id observation) {
    if (@available(macOS 14.0, *)) {
        if (observation && [observation respondsToSelector:@selector(chirality)]) {
            return motionHandednessFromChirality((NSInteger)[(VNHumanHandPoseObservation *)observation chirality]);
        }
    }
    return nil;
}
static void hands(NSArray<VNHumanHandPoseObservation *> *raw,NSMutableDictionary *points,NSMutableDictionary *handsMeta=nil) {
#define JOINT(k,v) @#k: VNHumanHandPoseObservationJointName##v
    NSDictionary *names=@{JOINT(wrist,Wrist),JOINT(thumbCMC,ThumbCMC),JOINT(thumbMP,ThumbMP),
        JOINT(thumbIP,ThumbIP),JOINT(thumb,ThumbTip),JOINT(indexMCP,IndexMCP),JOINT(indexPIP,IndexPIP),
        JOINT(indexDIP,IndexDIP),JOINT(index,IndexTip),JOINT(middleMCP,MiddleMCP),JOINT(middlePIP,MiddlePIP),
        JOINT(middleDIP,MiddleDIP),JOINT(middle,MiddleTip),JOINT(ringMCP,RingMCP),JOINT(ringPIP,RingPIP),
        JOINT(ringDIP,RingDIP),JOINT(ring,RingTip),JOINT(littleMCP,LittleMCP),JOINT(littlePIP,LittlePIP),
        JOINT(littleDIP,LittleDIP),JOINT(little,LittleTip)};
#undef JOINT
    // Screen slots: sort the two mirrored wrists. An isolated wrist cannot fill both slots.
    // Note: when hands cross the screen midline, slot keys ("L."/"R.") swap by screen x while
    // handsMeta[slot].handedness preserves Vision's anatomical chirality for SignalBus matching.
    NSMutableArray *ordered=[NSMutableArray array];
    for(VNHumanHandPoseObservation *o in raw){
        VNRecognizedPoint *w=[o recognizedPointForJointName:names[@"wrist"] error:nil];
        if(w.confidence>.2) [ordered addObject:@{@"x":@(1-w.x),@"pose":o}];
    }
    [ordered sortUsingDescriptors:@[[NSSortDescriptor sortDescriptorWithKey:@"x" ascending:YES]]];
    for(NSUInteger i=0;i<ordered.count;i++){
        NSString *slot=(ordered.count==1?[ordered[i][@"x"] doubleValue]<.5:i==0)?@"L":@"R";
        NSString *prefix=[slot stringByAppendingString:@"."];
        VNHumanHandPoseObservation *o=ordered[i][@"pose"];
        for(NSString *k in names) {
            NSArray *a=landmark([o recognizedPointForJointName:names[k] error:nil]);
            if(a) points[[prefix stringByAppendingString:k]]=a;
        }
        if(handsMeta){
            NSString *handedness=motionObservationHandedness(o);
            if(handedness) handsMeta[slot]=@{@"handedness":handedness};
        }
    }
}
static void body(VNHumanBodyPoseObservation *o, NSMutableDictionary *points){
#define BODY(k,v) @"body." @#k: VNHumanBodyPoseObservationJointName##v
    NSDictionary *names=@{BODY(nose,Nose),BODY(neck,Neck),BODY(root,Root),BODY(leftEye,LeftEye),
       BODY(rightEye,RightEye),BODY(leftEar,LeftEar),BODY(rightEar,RightEar),BODY(leftShoulder,LeftShoulder),
       BODY(rightShoulder,RightShoulder),BODY(leftElbow,LeftElbow),BODY(rightElbow,RightElbow),
       BODY(leftWrist,LeftWrist),BODY(rightWrist,RightWrist),BODY(leftHip,LeftHip),BODY(rightHip,RightHip),
       BODY(leftKnee,LeftKnee),BODY(rightKnee,RightKnee),BODY(leftAnkle,LeftAnkle),BODY(rightAnkle,RightAnkle)};
#undef BODY
    for(NSString *k in names) {
        NSArray *a=landmark([o recognizedPointForJointName:names[k] error:nil]);
        if(a)points[k]=a;
    }
}
static void lips(VNFaceObservation *o,NSMutableDictionary *points,NSMutableDictionary *values) {
    VNFaceLandmarkRegion2D *outer=o.landmarks.outerLips,*inner=o.landmarks.innerLips;
    if(!outer.pointCount||!inner.pointCount)return;
    CGRect box=o.boundingBox;
    double width=0, low=1,high=0,left=1,right=0;
    for(NSUInteger i=0;i<outer.pointCount;i++){
        CGPoint q=outer.normalizedPoints[i];
        left=std::min(left,q.x);right=std::max(right,q.x);
        double x=1-box.origin.x-box.size.width*q.x,y=1-box.origin.y-box.size.height*q.y;
        if(x>=0 && y>=0 && x<=1 && y<=1)
            points[[NSString stringWithFormat:@"face.lip%lu",(unsigned long)i]]=@[@(x),@(y),@(o.confidence)];
    }
    for(NSUInteger i=0;i<inner.pointCount;i++) {
        double y=inner.normalizedPoints[i].y;
        low=std::min(low,y);high=std::max(high,y);
    }
    width=right-left;
    values[@"face.open"]=@[@(std::clamp((high-low-.012)/.155,0.,1.)),@(o.confidence)];
    // Width is a continuous proxy, no categorical emotion inference.
    values[@"face.smile"]=@[@(std::clamp((width-.295)/.20,0.,1.)),@(o.confidence)];
}
@interface Tracker : NSObject<AVCaptureVideoDataOutputSampleBufferDelegate>
@property(copy) void (^send)(NSDictionary *);
@property(copy) void (^preview)(CVPixelBufferRef,NSDictionary *);
@property(copy) NSString *mode;
@property(strong) AVCaptureSession *session;
@property(strong) dispatch_queue_t queue;
@property(strong) VNDetectHumanHandPoseRequest *hand;
@property(strong) VNDetectHumanBodyPoseRequest *pose;
@property(strong) VNDetectFaceLandmarksRequest *face;
@end
@implementation Tracker
- (void)start {
    self.queue=dispatch_queue_create("motion.camera",DISPATCH_QUEUE_SERIAL);
    self.hand=[VNDetectHumanHandPoseRequest new]; self.hand.maximumHandCount=2;
    self.face=[VNDetectFaceLandmarksRequest new]; self.pose=[VNDetectHumanBodyPoseRequest new];
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL ok){
        if(!ok){auto emit=self.send;if(emit)emit(@{@"error":@"未取得相機權限，請到系統設定允許相機。"});return;}
        dispatch_async(self.queue,^{
            if(!self.send)return;
            AVCaptureDevice *device=[AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
            AVCaptureDeviceInput *input=device?[AVCaptureDeviceInput deviceInputWithDevice:device error:nil]:nil;
            AVCaptureSession *s=[AVCaptureSession new];
            AVCaptureVideoDataOutput *out=[AVCaptureVideoDataOutput new];
            if(!input||![s canAddInput:input]){self.send(@{@"error":@"找不到可用的相機"});return;}
            [s addInput:input];
            if([s canSetSessionPreset:AVCaptureSessionPreset1280x720])s.sessionPreset=AVCaptureSessionPreset1280x720;
            out.alwaysDiscardsLateVideoFrames=YES;
            [out setSampleBufferDelegate:self queue:self.queue];
            if(![s canAddOutput:out]){self.send(@{@"error":@"相機無法輸出影格"});return;}
            [s addOutput:out];
            AVCaptureConnection *connection=[out connectionWithMediaType:AVMediaTypeVideo];
            if(connection.isVideoMirroringSupported){connection.automaticallyAdjustsVideoMirroring=NO;connection.videoMirrored=NO;}
            self.session=s; [s startRunning];
            if(!s.isRunning)self.send(@{@"error":@"相機無法開始，請確認裝置和相機權限後再試。"});
        });
    }];
}
- (void)stop {
    self.preview=nil;
    dispatch_async(self.queue,^{[self.session stopRunning]; self.session=nil; self.send=nil;});
}
- (void)captureOutput:(AVCaptureOutput*)output didOutputSampleBuffer:(CMSampleBufferRef)sample fromConnection:(AVCaptureConnection*)connection {
    @autoreleasepool {
        CVPixelBufferRef image=CMSampleBufferGetImageBuffer(sample);
        if(!image || !CVPixelBufferGetHeight(image))return;
        double aspect=double(CVPixelBufferGetWidth(image))/CVPixelBufferGetHeight(image);
        double t=CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample))*1000;
        NSArray *requests=[self.mode isEqual:@"face"]?@[self.face]:[self.mode isEqual:@"body"]?@[self.pose]:
              [self.mode isEqual:@"all"]?@[self.hand,self.face,self.pose]:@[self.hand];
        VNImageRequestHandler *handler=[[VNImageRequestHandler alloc] initWithCVPixelBuffer:image options:@{}];
        NSMutableDictionary *q=[NSMutableDictionary dictionary],*v=[NSMutableDictionary dictionary],*meta=[NSMutableDictionary dictionary];
        if([handler performRequests:requests error:nil]){
            if([requests containsObject:self.hand])hands(self.hand.results,q,meta);
            if([requests containsObject:self.pose]&&self.pose.results.count==1)body(self.pose.results.firstObject,q);
            if([requests containsObject:self.face]&&self.face.results.count==1)lips(self.face.results.firstObject,q,v);
        }
        NSDictionary *frame=@{@"v":@1,@"t":@(t),@"aspect":@(aspect),@"points":q,@"values":v,@"handsMeta":meta};
        auto emit=self.send;if(emit)emit(frame);
        auto present=self.preview;if(present)present(image,frame);
    }
}
@end
