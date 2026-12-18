// Optional main-thread probe for the navigation app that owns this session.
#import <CarPlay/CarPlay.h>

NSDictionary *DashboardCapabilities(CPNavigationSession *session,
                                    CPInstrumentClusterController *cluster) {
    UIWindow *window = cluster.instrumentClusterWindow;
    NSMutableDictionary *result = [@{@"controller": @(cluster != nil),
                                     @"window": @(window != nil),
                                     @"session": @(session != nil)} mutableCopy];
    if (window) {
        CGRect bounds = window.bounds;
        result[@"windowPoints"] = @[@(bounds.origin.x), @(bounds.origin.y),
                                     @(bounds.size.width), @(bounds.size.height)];
        CGRect area = window.safeAreaLayoutGuide.layoutFrame;
        result[@"safeAreaPoints"] = @[@(area.origin.x), @(area.origin.y),
                                      @(area.size.width), @(area.size.height)];
        result[@"scale"] = @(window.screen.scale);
        result[@"compass"] = @(cluster.compassSetting);
        result[@"speedLimit"] = @(cluster.speedLimitSetting);
    }
    if (@available(iOS 27.0, *)) {
        if (session) {
            result[@"sharingSupported"] = @(session.routeSharingSupported);
            result[@"sharingEnabled"] = @(session.routeSharingEnabled);
        }
    }
    return result;
}
