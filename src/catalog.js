// Every look you can choose, in one place: desktop effects, colours, vibes and lyric styles.
// Used by the effects engine, the lyrics, the look studio and the stage.
window.LOOKS = (function () {
  const EFFECTS = {
    edge: { label: "Liquid edge", hint: "Flowing light around the screen" },
    aurora: { label: "Aurora", hint: "Northern lights along the top" },
    wave: { label: "Sound wave", hint: "The real sound, drawn along the bottom" },
    bars: { label: "Skyline", hint: "Equaliser towers along the bottom" },
    embers: { label: "Embers", hint: "Glowing sparks that rise with the music" },
    fireworks: { label: "Fireworks", hint: "Bursts on the big beats" },
    shockwave: { label: "Shockwaves", hint: "Rings of light on the bass" },
    ink: { label: "Ink splashes", hint: "Paint that blooms and fades" },
    lightning: { label: "Lightning", hint: "Bolts along the edges when it gets loud" },
    warp: { label: "Warp speed", hint: "Stars flying past, faster when it's loud" },
    petals: { label: "Petals", hint: "Petals drifting down" },
    rain: { label: "Neon rain", hint: "Glowing rain with splashes" },
    wash: { label: "Colour wash", hint: "A soft tint that breathes" },
    covers: { label: "Cover burst", hint: "The album cover shatters in 3D when the song changes" },
    card: { label: "Song intro", hint: "A title card when a new song starts" },
  };
  const COLORS = {
    album: { label: "Album" }, // GP.palette()
    rainbow: { label: "Rainbow", list: ["#ff3b6b", "#ffb02e", "#4be36a", "#2ec5ff", "#a86bff"] },
    fire: { label: "Fire", list: ["#ff2d1a", "#ff7a18", "#ffd23f"] },
    ice: { label: "Ice", list: ["#e6fbff", "#6fd8ff", "#3f7bff"] },
    toxic: { label: "Toxic", list: ["#b6ff2e", "#2effa0", "#12c48b"] },
    sunset: { label: "Sunset", list: ["#ff5f6d", "#ffa35c", "#8f5bff"] },
    vapor: { label: "Vaporwave", list: ["#ff71ce", "#01cdfe", "#b967ff"] },
    gold: { label: "Gold", list: ["#fff1b8", "#ffc93c", "#d98e04"] },
  };
  // settings.fx: strength 0-100, color = key of COLORS, on = effect ids
  const FX_DEFAULTS = { vibe: "party", strength: 60, color: "album", auto: false, on: ["edge", "wave", "embers", "shockwave", "covers", "card"] };
  // One click sets the effects, colours and lyrics together. Lyric size is always left alone.
  const VIBES = {
    chill: { label: "Chill", strength: 40, color: "album", on: ["edge", "aurora", "card"], lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "sweep", entrance: "melt" } },
    party: { label: "Party", strength: 60, color: "album", on: ["edge", "wave", "embers", "shockwave", "covers", "card"], lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "flow", entrance: "pop" } },
    nuts: { label: "Go nuts", strength: 95, color: "rainbow", on: ["edge", "bars", "embers", "fireworks", "shockwave", "ink", "lightning", "warp", "covers", "card"], lyrics: { font: "poster", effect: "outline", color: "#ffffff", mode: "bounce", entrance: "slam" } },
    storm: { label: "Storm", strength: 70, color: "ice", on: ["rain", "lightning", "edge", "wash", "card"], lyrics: { font: "condensed", effect: "neon", color: "#5cc8ff", mode: "sweep", entrance: "glitch" } },
    space: { label: "Deep space", strength: 65, color: "sunset", on: ["warp", "aurora", "shockwave", "covers", "card"], lyrics: { font: "modern", effect: "neon", color: "#b388ff", mode: "flow", entrance: "fly" } },
    inferno: { label: "Inferno", strength: 80, color: "fire", on: ["edge", "embers", "bars", "shockwave", "card"], lyrics: { font: "poster", effect: "glow", color: "#ff9f43", mode: "bounce", entrance: "slam" } },
    romance: { label: "Romance", strength: 50, color: "sunset", on: ["petals", "edge", "aurora", "covers", "card"], lyrics: { font: "handwritten", effect: "glow", color: "#ffffff", mode: "sweep", entrance: "melt" } },
    vapor: { label: "Vaporwave", strength: 65, color: "vapor", on: ["edge", "wave", "wash", "covers", "card"], lyrics: { font: "modern", effect: "neon", color: "#ff7ad9", mode: "flow", entrance: "glitch" } },
    edges: { label: "Just edges", strength: 50, color: "album", on: ["edge"], lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "still", entrance: "rise" } },
  };
  // Added to settings.lyricsStyle beside size, font, effect and color.
  const LYRIC_MODES = {
    still: { label: "Still", hint: "Whole line, no movement" },
    sweep: { label: "Sing along", hint: "Colour fills each word as it's sung" },
    flow: { label: "Colour flow", hint: "Moving colours run through the words" },
    bounce: { label: "Bounce", hint: "Words jump with the beat" },
  };
  const LYRIC_ENTRANCES = {
    rise: { label: "Rise" },
    pop: { label: "Word pop" },
    melt: { label: "Melt in" },
    slam: { label: "Slam" },
    fly: { label: "3D fly-in" },
    type: { label: "Typewriter" },
    glitch: { label: "Glitch" },
  };
  const LYRIC_PLACES = { bottom: { label: "Bottom" }, middle: { label: "Middle" }, top: { label: "Top" } };
  const LYRIC_EXTRAS = { mode: "sweep", entrance: "pop", place: "bottom" };
  return { EFFECTS, COLORS, FX_DEFAULTS, VIBES, LYRIC_MODES, LYRIC_ENTRANCES, LYRIC_PLACES, LYRIC_EXTRAS };
})();
