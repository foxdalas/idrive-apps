// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

module.exports = {
    title: 'G65 HUD', what: 'HUD', look: { name: 'Layouts' },
    tabs: ['windshield', 'look', 'readouts', 'position', 'alerts', 'gmeter', 'settings'],
    settings: ['units', 'clock', 'timeZone', 'tankLitres', 'redline', 'shiftBefore', 'coldGuard', 'positionMarker', 'accent',
        'hudTheme', 'dayTheme', 'showClock', 'showOil', 'showCoolant', 'showBoost', 'engineData', 'autoStart'],
    modeCheck: ['HMI', 'MDrive', 'Sport2']
};
