export type ApplicationOverviewWindow = {
    skip_taskbar: boolean;
    minimized: boolean;
};

export function shouldShowInApplicationOverview<
    TWindow extends ApplicationOverviewWindow,
>(
    window: TWindow,
    applicationWindows: readonly TWindow[],
    dashItActive: boolean
): boolean {
    return (
        !window.skip_taskbar &&
        !(dashItActive && window.minimized) &&
        applicationWindows.includes(window)
    );
}
