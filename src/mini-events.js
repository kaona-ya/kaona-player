// What the main window (hosts/host-tauri.js) and the mini-player's window (mini.js) tell each other, one name for both.
export const MINI_STATE = 'mini:state'; // main → mini: the song, whether it plays, where it is
export const MINI_CMD = 'mini:cmd';     // mini → main: { cmd, time? }
