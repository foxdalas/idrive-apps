# Dashboard display lifetime

## Current scope

The 0.1.4 manual navigation reader has no live cluster output. The display session is a host-side contract. The 200 ms maximum frame age used in tests is illustrative. It has no measured relationship to a stationary phone, the MGU decoder or the instrument cluster.

A repeated capture timestamp can preserve identical rendered stages with identical absolute deadlines. It cannot reset a timer, extend a maneuver or restore a withdrawn layer. A changed rendering, earlier or later deadline, or failed visibility check at that timestamp withdraws the layer. The host must pass the original capture timestamp when reusing an image. Report loss of display ownership immediately even if the decoder has no new frame.

## Open road-test blocker

Do not use the cluster overlay on the road until stationary video cadence, interruption detection and withdrawal latency have been measured and validated on the target. No hold-last-frame policy has been enabled.

On an authorized stationary bench, record monotonic times for complete decoded frames, transport activity, stream identity, decoder errors, independent display ownership, confirmed crop and actual panel changes. Compare a static map, an animated map, active guidance, route end, foreground change, disconnection and reconnection. Collect timing and state only. Obtain a phone-side baseline separately. A screen recording at a fixed refresh rate cannot establish source packet cadence.

If RTP is present, distinguish reordering from confirmed loss. Reject a changed source or epoch and invalidate damaged video until a verified independent recovery frame, such as an H.264 IDR, has decoded. Compare same-source packet gaps to decoded-frame gaps. RTCP sender reports can indicate sender activity while video remains stalled. Neither transport signal by itself proves that a retained picture is current. Do not assume RTP or RTCP is observable on the BMW path.

Before choosing a timeout, compare the longest healthy static gaps with the time to withdraw during actual stalls, including a stalled decoder with continuing packets. If the observations cannot distinguish these cases, keep the overlay withdrawn. Never extend the display grant, crop confirmation, cue or lane deadlines using media activity. Warning and assistance takeover must withdraw immediately.
