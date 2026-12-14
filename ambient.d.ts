import "@girs/gjs";
import "@girs/gjs/dom";
import "@girs/gnome-shell/ambient";
import "@girs/gnome-shell/extensions/global";

declare module "@girs/gnome-shell/misc/extensionUtils" {
    enum ExtensionState {
        ACTIVE = ENABLED,
    }
}
