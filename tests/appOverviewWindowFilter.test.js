'use strict';

import {shouldShowInApplicationOverview} from '../build/src/appOverviewWindowFilter.js';

function assertEqual(actual, expected, message) {
    if (actual !== expected) {
        throw new Error(
            `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
        );
    }
}

const minimizedApplicationWindow = {minimized: true, skip_taskbar: false};
const visibleApplicationWindow = {minimized: false, skip_taskbar: false};
const otherWindow = {minimized: false, skip_taskbar: false};
const skippedApplicationWindow = {minimized: false, skip_taskbar: true};
const applicationWindows = [
    visibleApplicationWindow,
    minimizedApplicationWindow,
    skippedApplicationWindow,
];

assertEqual(
    shouldShowInApplicationOverview(
        minimizedApplicationWindow,
        applicationWindows,
        false
    ),
    true,
    'without Dash It, application overview must include minimized windows'
);
assertEqual(
    shouldShowInApplicationOverview(
        minimizedApplicationWindow,
        applicationWindows,
        true
    ),
    false,
    'Dash It already shows the minimized window'
);
assertEqual(
    shouldShowInApplicationOverview(
        visibleApplicationWindow,
        applicationWindows,
        true
    ),
    true,
    'Dash It must not hide visible application windows'
);
assertEqual(
    shouldShowInApplicationOverview(otherWindow, applicationWindows, true),
    false,
    'application overview must exclude windows from other applications'
);
assertEqual(
    shouldShowInApplicationOverview(
        skippedApplicationWindow,
        applicationWindows,
        false
    ),
    false,
    'application overview must retain the native skip-taskbar exclusion'
);

console.log('application overview window filter tests passed');
