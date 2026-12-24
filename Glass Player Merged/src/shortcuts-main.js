// Keyboard shortcuts that work in any app (Windows hotkeys). Runs in the main process.
const { isAccel } = require("./settings");

// Keys the player itself uses while it's in front, so a shortcut never does two things at once.
const IN_WINDOW = ["Control+F"];

/* createShortcuts({ globalShortcut, actions, settings, save, changed })
     actions  [{ id, label, accel, run, when }]; when() false: not offered and not registered */
module.exports = function createShortcuts({ globalShortcut, actions, settings, save, changed }) {
  const ok = {};
  let capturing = false; // new keys are being pressed
  const accelOf = (a) => settings().shortcuts[a.id] || a.accel;
  const usable = () => actions.filter((a) => !a.when || a.when());

  function claim(accel, run) {
    try {
      return globalShortcut.register(accel, run);
    } catch (e) {
      return false; // not a valid combination
    }
  }
  function info() {
    return { on: !!settings().shortcutsOn, actions: usable().map((a) => ({ id: a.id, label: a.label, accel: accelOf(a), ok: !!ok[a.id] })) };
  }
  function register() {
    globalShortcut.unregisterAll();
    for (const a of actions) ok[a.id] = false;
    if (settings().shortcutsOn && !capturing) for (const a of usable()) ok[a.id] = claim(accelOf(a), a.run);
    changed(info());
  }

  return {
    info,
    register,
    // While new keys are being pressed, the shortcuts are paused so the press reaches the window.
    capture(on) {
      capturing = on;
      if (on) globalShortcut.unregisterAll();
      else register();
    },
    set(id, accel) {
      capturing = false;
      const action = usable().find((a) => a.id === id);
      let error = null;
      if (!action || !isAccel(accel)) error = "That didn't work. Try again.";
      else if (!/(Control|Alt|Super)\+/.test(accel) && !/^(Shift\+)?F\d+$/.test(accel)) error = "Add Ctrl or Alt, so normal typing doesn't set it off.";
      else if (IN_WINDOW.includes(accel)) error = "The player already uses that one for searching.";
      else {
        // Also the ones that aren't offered right now, or they'd clash once they are.
        const other = actions.find((a) => a.id !== id && accelOf(a) === accel);
        globalShortcut.unregisterAll();
        if (other) error = usable().includes(other) ? `Already used for \u201c${other.label}\u201d.` : `Kept for \u201c${other.label}\u201d, which comes with the Spicetify extension.`;
        else if (!claim(accel, () => {})) error = "Another app is already using that. Pick different keys.";
        else save({ ...settings().shortcuts, [id]: accel });
      }
      register();
      return { ok: !error, error };
    },
    reset() {
      save({});
      register();
    },
  };
};
