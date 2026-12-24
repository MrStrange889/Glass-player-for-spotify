// Every look you can choose, in one place: desktop effects, colours, vibes and lyric styles.
// Used by the effects engine, the lyrics, the look studio, the stage and the main process.
(function () {
  // group: "always" is drawn all the time, "beat" goes off with the music, "song" when the song changes
  const EFFECTS = {
    edge: { group: "always", label: "Liquid edge", hint: "Flowing light around the screen" },
    comets: { group: "always", label: "Comets", hint: "Two lights chasing each other round the edge" },
    aurora: { group: "always", label: "Aurora", hint: "Northern lights along the top" },
    wave: { group: "always", label: "Sound wave", hint: "The real sound, drawn along the bottom" },
    bars: { group: "always", label: "Skyline", hint: "Equaliser towers along the bottom" },
    embers: { group: "always", label: "Embers", hint: "Glowing sparks that rise with the music" },
    sparkles: { group: "always", label: "Sparkles", hint: "Tiny lights that twinkle with the cymbals" },
    bokeh: { group: "always", label: "Bokeh", hint: "Soft, out-of-focus lights floating by" },
    smoke: { group: "always", label: "Smoke", hint: "Coloured smoke rolling up from below" },
    warp: { group: "always", label: "Warp speed", hint: "Stars flying past, faster when it's loud" },
    petals: { group: "always", label: "Petals", hint: "Petals drifting down" },
    rain: { group: "always", label: "Neon rain", hint: "Glowing rain with splashes" },
    wash: { group: "always", label: "Colour wash", hint: "A soft tint that breathes" },
    shockwave: { group: "beat", label: "Shockwaves", hint: "Rings of light on the bass" },
    frames: { group: "beat", label: "Frame pulse", hint: "A line of light that runs inwards" },
    droplets: { group: "beat", label: "Droplets", hint: "Splashes of bright drops" },
    ink: { group: "beat", label: "Ink splashes", hint: "Paint that blooms and fades" },
    fireworks: { group: "beat", label: "Fireworks", hint: "Bursts on the big beats" },
    lightning: { group: "beat", label: "Lightning", hint: "Bolts along the edges when it gets loud" },
    covers: { group: "song", label: "Cover burst", hint: "The album cover shatters in 3D" },
    confetti: { group: "song", label: "Confetti", hint: "Paper from both bottom corners" },
    card: { group: "song", label: "Song intro", hint: "A title card for the new song" },
  };
  const GROUPS = { always: "All the time", beat: "On the beat", song: "When the song changes" };
  const COLORS = {
    album: { label: "Album" }, // GP.palette()
    rainbow: { label: "Rainbow", list: ["#ff3b6b", "#ffb02e", "#4be36a", "#2ec5ff", "#a86bff"] },
    fire: { label: "Fire", list: ["#ff2d1a", "#ff7a18", "#ffd23f"] },
    ice: { label: "Ice", list: ["#e6fbff", "#6fd8ff", "#3f7bff"] },
    toxic: { label: "Toxic", list: ["#b6ff2e", "#2effa0", "#12c48b"] },
    sunset: { label: "Sunset", list: ["#ff5f6d", "#ffa35c", "#8f5bff"] },
    vapor: { label: "Vaporwave", list: ["#ff71ce", "#01cdfe", "#b967ff"] },
    candy: { label: "Candy", list: ["#ff4fb8", "#9a5cff", "#4fd8ff"] },
    gold: { label: "Gold", list: ["#fff1b8", "#ffc93c", "#d98e04"] },
    custom: { label: "Your own" }, // settings.fx.custom
  };
  // Fine-tuning, in percent. A vibe leaves these alone; your own saved looks remember them.
  const TUNING = { beat: 100, speed: 100, reach: 100, sides: { top: true, right: true, bottom: true, left: true }, amt: {} };
  const RANGES = { strength: [0, 100], beat: [0, 200], speed: [20, 250], reach: [30, 350], amt: [10, 250] };
  // settings.fx: strength 0-100, color = key of COLORS, on = effect ids, amt = { effect id: how much of it }
  const FX_DEFAULTS = {
    vibe: "party", strength: 60, color: "album", auto: false,
    on: ["edge", "comets", "wave", "embers", "shockwave", "covers", "confetti", "card"],
    custom: ["#ff3d9a", "#6a5cff", "#22d3ee"],
    ...TUNING,
  };
  // One click sets the effects, colours and lyrics together. Lyric size is always left alone.
  const VIBES = {
    chill: { label: "Chill", strength: 40, color: "album", on: ["edge", "aurora", "sparkles", "bokeh", "card"], lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "sweep", entrance: "melt" } },
    party: { label: "Party", strength: 60, color: "album", on: FX_DEFAULTS.on, lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "flow", entrance: "pop" } },
    nuts: { label: "Go nuts", strength: 95, color: "rainbow", on: ["edge", "comets", "bars", "embers", "warp", "shockwave", "frames", "droplets", "ink", "fireworks", "lightning", "covers", "confetti", "card"], lyrics: { font: "poster", effect: "outline", color: "#ffffff", mode: "bounce", entrance: "slam" } },
    storm: { label: "Storm", strength: 70, color: "ice", on: ["edge", "smoke", "rain", "wash", "lightning", "card"], lyrics: { font: "condensed", effect: "neon", color: "#5cc8ff", mode: "sweep", entrance: "glitch" } },
    space: { label: "Deep space", strength: 65, color: "sunset", on: ["aurora", "sparkles", "warp", "shockwave", "covers", "card"], lyrics: { font: "modern", effect: "neon", color: "#b388ff", mode: "flow", entrance: "fly" } },
    inferno: { label: "Inferno", strength: 80, color: "fire", on: ["edge", "bars", "embers", "smoke", "shockwave", "card"], lyrics: { font: "poster", effect: "glow", color: "#ff9f43", mode: "bounce", entrance: "slam" } },
    romance: { label: "Romance", strength: 50, color: "sunset", on: ["edge", "aurora", "bokeh", "petals", "covers", "card"], lyrics: { font: "handwritten", effect: "glow", color: "#ffffff", mode: "sweep", entrance: "melt" } },
    vapor: { label: "Vaporwave", strength: 65, color: "vapor", on: ["edge", "wave", "wash", "frames", "covers", "card"], lyrics: { font: "modern", effect: "neon", color: "#ff7ad9", mode: "flow", entrance: "glitch" } },
    edges: { label: "Just edges", strength: 50, color: "album", on: ["edge"], lyrics: { font: "modern", effect: "glow", color: "#ffffff", mode: "still", entrance: "rise" } },
  };

  // settings.lyricsStyle: { size, font, effect, color, mode, entrance, place }
  const LYRIC_FONTS = {
    modern: { label: "Modern", css: '"Segoe UI Variable Display"' },
    sleek: { label: "Sleek", css: '"Bahnschrift"', weight: 700, space: "0.01em" },
    classic: { label: "Classic", css: "Georgia" },
    elegant: { label: "Elegant", css: "Georgia", weight: 700, slant: "italic", space: "0" },
    condensed: { label: "Condensed", css: '"Bahnschrift Condensed", "Bahnschrift"', weight: 700 },
    poster: { label: "Poster", css: "Impact", weight: 400 },
    handwritten: { label: "Handwritten", css: '"Segoe Print"', weight: 700 },
    script: { label: "Script", css: '"Segoe Script", "Ink Free"', weight: 700, space: "0" },
    typewriter: { label: "Typewriter", css: "Consolas", weight: 700 },
    playful: { label: "Playful", css: '"Comic Sans MS"', weight: 700 },
  };
  const LYRIC_EFFECTS = { glow: "Glow", neon: "Neon", outline: "Outline", shadow: "Shadow", box: "Boxed", plain: "Plain" };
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
  const LYRIC_DEFAULTS = { size: 46, font: "modern", effect: "glow", color: "#ffffff" };
  const LYRIC_EXTRAS = { mode: "sweep", entrance: "pop", place: "bottom" };
  const LYRIC_SIZE = [22, 96];

  const LOOKS = { EFFECTS, GROUPS, COLORS, TUNING, RANGES, FX_DEFAULTS, VIBES, LYRIC_FONTS, LYRIC_EFFECTS, LYRIC_MODES, LYRIC_ENTRANCES, LYRIC_PLACES, LYRIC_DEFAULTS, LYRIC_EXTRAS, LYRIC_SIZE };
  if (typeof module !== "undefined") module.exports = LOOKS;
  else window.LOOKS = LOOKS;
})();
