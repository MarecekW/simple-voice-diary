// The sounds of the step between two entries, each padded with silence to about 6 s: the
// player times the step by how far its sound has played. In a module of their own so that tests can stand in for them.

export const STEP_SOUNDS = {
  entry: require("../../assets/sounds/tone-entry.m4a") as number,
  day: require("../../assets/sounds/tone-day.m4a") as number,
  silence: require("../../assets/sounds/silence.m4a") as number,
};

/** One of the deck's keys going down. */
export const KEY_SOUND = require("../../assets/sounds/key.m4a") as number;
