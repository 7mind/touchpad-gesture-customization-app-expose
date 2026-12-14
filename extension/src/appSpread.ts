import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {SearchController} from 'resource:///org/gnome/shell/ui/searchController.js';
import {Workspace} from 'resource:///org/gnome/shell/ui/workspace.js';
import {WorkspaceThumbnail} from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import {shouldShowInApplicationOverview} from './appOverviewWindowFilter.js';
import type {OverviewPreviewIcons} from './overviewPreviewIcons.js';
import {
    getOverviewWorkspaces,
    invalidateWorkspaceLayout,
} from './overviewInternals.js';

const DASH_IT_UUID = 'dash-it@mr-pixel-dev';

export class ApplicationWindowOverview {
    private _app: Shell.App | null = null;
    private _windows: Meta.Window[] = [];
    private _hiddenSignalId = 0;
    private _showAppsButtonSignalId = 0;
    private _windowsChangedSignalId = 0;
    private _workspaceIsOverviewWindow?: typeof Workspace.prototype._isOverviewWindow;
    private _thumbnailIsOverviewWindow?: typeof WorkspaceThumbnail.prototype._isOverviewWindow;
    private _shouldTriggerSearch?: typeof SearchController.prototype._shouldTriggerSearch;
    private _searchEntryOpacity = 255;
    private _searchEntryReactive = true;
    readonly supported: boolean;
    private readonly _icons: OverviewPreviewIcons;

    constructor(icons: OverviewPreviewIcons) {
        this._icons = icons;
        this.supported =
            !Main.overview.isDummy &&
            typeof Workspace.prototype._isOverviewWindow === 'function' &&
            typeof WorkspaceThumbnail.prototype._isOverviewWindow ===
                'function';
    }

    get active(): boolean {
        return this._app !== null;
    }

    show(app: Shell.App): boolean {
        if (!this.supported || this.active) return false;

        this._app = app;
        this._updateWindows();

        if (!this._windows.some(this._hasWindow)) {
            this._app = null;
            this._windows = [];
            return false;
        }

        this._icons.setApplicationOverview(true);
        this._patchWindowFiltering();
        this._disableSearch();
        this._addApplicationWorkspaceWindows();
        this._removeFilteredWorkspaceWindows();
        this._invalidateLayouts();

        this._hiddenSignalId = Main.overview.connect('hidden', () =>
            this.hide()
        );
        this._showAppsButtonSignalId =
            Main.overview.dash.showAppsButton.connect('notify::checked', () => {
                if (Main.overview.dash.showAppsButton.checked)
                    this.restoreDefaultOverview();
            });
        this._windowsChangedSignalId = app.connect('windows-changed', () => {
            this._updateWindows();

            if (this._windows.filter(this._hasWindow).length <= 1)
                Main.overview.hide();
        });

        return true;
    }

    hide(): void {
        if (!this.active) return;

        if (this._hiddenSignalId !== 0) {
            Main.overview.disconnect(this._hiddenSignalId);
            this._hiddenSignalId = 0;
        }

        if (this._showAppsButtonSignalId !== 0) {
            Main.overview.dash.showAppsButton.disconnect(
                this._showAppsButtonSignalId
            );
            this._showAppsButtonSignalId = 0;
        }

        if (this._app && this._windowsChangedSignalId !== 0) {
            this._app.disconnect(this._windowsChangedSignalId);
            this._windowsChangedSignalId = 0;
        }

        this._restoreSearch();
        this._removeWindowsRejectedByRestoredFilter();
        this._restoreWindowFiltering();

        const remaining = this._windows.filter(this._hasWindow);
        if (remaining.length === 1 && !Main.overview.visible)
            Main.activateWindow(remaining[0]);

        this._app = null;
        this._windows = [];
        this._icons.setApplicationOverview(false);
        this._invalidateLayouts();
    }

    private _invalidateLayouts(): void {
        for (const workspace of getOverviewWorkspaces())
            invalidateWorkspaceLayout(workspace, {unfreeze: true});
    }

    restoreDefaultOverview(): void {
        if (!this.active) return;

        this.hide();
        this._refreshWorkspaceWindows();
    }

    private readonly _hasWindow = (window: Meta.Window): boolean =>
        shouldShowInApplicationOverview(
            window,
            this._windows,
            Main.extensionManager.lookup(DASH_IT_UUID)?.state ===
                ExtensionState.ACTIVE
        );

    private _updateWindows(): void {
        if (this._app === null) {
            this._windows = [];
            return;
        }

        this._windows = this._app.get_windows();
    }

    private _patchWindowFiltering(): void {
        const hasWindow = this._hasWindow;
        const getThumbnailIsOverviewWindow = () =>
            this._thumbnailIsOverviewWindow;
        const workspacePrototype = Workspace.prototype;
        const thumbnailPrototype = WorkspaceThumbnail.prototype;

        this._workspaceIsOverviewWindow = workspacePrototype._isOverviewWindow;
        this._thumbnailIsOverviewWindow = thumbnailPrototype._isOverviewWindow;

        workspacePrototype._isOverviewWindow = hasWindow;

        thumbnailPrototype._isOverviewWindow = function (
            this: WorkspaceThumbnail,
            windowActor: Meta.WindowActor
        ) {
            const thumbnailIsOverviewWindow = getThumbnailIsOverviewWindow();

            if (thumbnailIsOverviewWindow === undefined)
                throw new Error('Missing thumbnail overview window filter');

            const metaWindow = windowActor.metaWindow;

            return (
                metaWindow !== null &&
                thumbnailIsOverviewWindow.call(this, windowActor) &&
                hasWindow(metaWindow)
            );
        };
    }

    private _restoreWindowFiltering(): void {
        if (this._workspaceIsOverviewWindow !== undefined) {
            Workspace.prototype._isOverviewWindow =
                this._workspaceIsOverviewWindow;
            this._workspaceIsOverviewWindow = undefined;
        }

        if (this._thumbnailIsOverviewWindow !== undefined) {
            WorkspaceThumbnail.prototype._isOverviewWindow =
                this._thumbnailIsOverviewWindow;
            this._thumbnailIsOverviewWindow = undefined;
        }
    }

    private _refreshWorkspaceWindows(): void {
        const {workspaceManager} = global;

        for (let i = 0; i < workspaceManager.nWorkspaces; i++) {
            const metaWorkspace = workspaceManager.get_workspace_by_index(i);

            if (metaWorkspace === null)
                throw new Error(`Missing workspace at index ${i}`);

            const windows = metaWorkspace.list_windows();
            windows.forEach(window =>
                metaWorkspace.emit('window-added', window)
            );
        }
    }

    private _addApplicationWorkspaceWindows(): void {
        for (const workspace of getOverviewWorkspaces()) {
            for (const window of this._windows) {
                const shouldAdd =
                    !workspace.containsMetaWindow(window) &&
                    workspace._isMyWindow(window) &&
                    this._hasWindow(window);

                if (!shouldAdd) continue;

                if (workspace._skipTaskbarSignals.has(window)) {
                    if (window.get_compositor_private() !== null)
                        workspace._addWindowClone(window);
                } else {
                    workspace._doAddWindow(window);
                }
            }
        }
    }

    private _removeWindowsRejectedByRestoredFilter(): void {
        const workspaceIsOverviewWindow = this._workspaceIsOverviewWindow;

        if (workspaceIsOverviewWindow === undefined)
            throw new Error('Missing workspace overview window filter');

        for (const workspace of getOverviewWorkspaces()) {
            for (const window of this._windows) {
                if (
                    workspace.containsMetaWindow(window) &&
                    !workspaceIsOverviewWindow.call(
                        workspace as unknown as Workspace,
                        window
                    )
                )
                    workspace._doRemoveWindow(window);
            }
        }
    }

    // When the filter is installed mid-gesture, Workspaces have already been
    // populated unfiltered. We need to evict the windows that no longer pass
    // the filter — but NOT touch windows that should remain visible: GNOME's
    // _doAddWindow re-animates new clones from scale 0 → 1, so emitting
    // window-removed+window-added for an already-visible window makes it
    // collapse to a dot and pop back out. Emit window-removed only for the
    // windows being filtered out; app windows keep their existing clones and
    // animate smoothly into their new layout positions.
    private _removeFilteredWorkspaceWindows(): void {
        const {workspaceManager} = global;

        for (let i = 0; i < workspaceManager.nWorkspaces; i++) {
            const metaWorkspace = workspaceManager.get_workspace_by_index(i);

            if (metaWorkspace === null)
                throw new Error(`Missing workspace at index ${i}`);

            metaWorkspace.list_windows().forEach(window => {
                if (!this._hasWindow(window))
                    metaWorkspace.emit('window-removed', window);
            });
        }

        // The window-removed emit above only reaches Workspaces bound to a
        // metaWorkspace (the primary-monitor Workspaces and the workspace
        // thumbnails). With workspaces-only-on-primary (the default) the
        // Workspace shown on each secondary monitor is constructed with
        // metaWorkspace === null and is driven by monitor signals instead, so
        // the emit never evicts its non-app clones. Remove them directly from
        // every live overview Workspace; containsMetaWindow keeps this
        // idempotent, so clones already removed via the emit are skipped.
        const windows = global
            .get_window_actors()
            .map(actor => actor.metaWindow)
            .filter((window): window is Meta.Window => window !== null);

        for (const workspace of getOverviewWorkspaces()) {
            for (const window of windows) {
                if (
                    !this._hasWindow(window) &&
                    workspace.containsMetaWindow(window)
                )
                    workspace._doRemoveWindow(window);
            }
        }
    }

    private _disableSearch(): void {
        const searchEntry = Main.overview.searchEntry;

        if (searchEntry) {
            this._searchEntryOpacity = searchEntry.opacity;
            this._searchEntryReactive = searchEntry.reactive;
            searchEntry.opacity = 0;
            searchEntry.reactive = false;
        }

        if (!SearchController.prototype._shouldTriggerSearch) return;

        this._shouldTriggerSearch =
            SearchController.prototype._shouldTriggerSearch;
        SearchController.prototype._shouldTriggerSearch = () => false;
    }

    private _restoreSearch(): void {
        const searchEntry = Main.overview.searchEntry;

        if (searchEntry) {
            searchEntry.opacity = this._searchEntryOpacity;
            searchEntry.reactive = this._searchEntryReactive;
        }

        if (this._shouldTriggerSearch !== undefined) {
            SearchController.prototype._shouldTriggerSearch =
                this._shouldTriggerSearch;
            this._shouldTriggerSearch = undefined;
        }
    }
}
