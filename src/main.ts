import "./styles.css";

/**
 * Sound options available for a single metronome beat.
 */
type SoundType = "accent" | "beep" | "click" | "none";

/**
 * Configuration for a single beat within a bar.
 */
interface BeatConfig {
  /** The sound to play for this beat. */
  sound: SoundType;
  /** Whether the visual flash should trigger for this beat. */
  flash: boolean;
}

/**
 * Runtime state of the metronome application.
 */
interface MetronomeState {
  /** Tempo in beats per minute. */
  bpm: number;
  /** Number of beats in one bar. */
  beatsPerBar: number;
  /** Whether the metronome is currently playing. */
  isPlaying: boolean;
  /** Index of the currently active beat, or -1 when stopped. */
  currentBeat: number;
  /** Per-beat configurations for the current bar. */
  beats: BeatConfig[];
}

/**
 * Descriptor for a selectable sound option in the UI.
 */
interface SoundOption {
  /** The sound value. */
  value: SoundType;
  /** The visible label. */
  label: string;
}

const MIN_BPM = 30;
const MAX_BPM = 240;
const MIN_BEATS = 1;
const MAX_BEATS = 12;
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SECONDS = 0.1;
const RESYNC_DELAY_SECONDS = 0.05;

const SOUND_OPTIONS: readonly SoundOption[] = [
  { value: "accent", label: "Akzent (hoch)" },
  { value: "beep", label: "Beep" },
  { value: "click", label: "Click" },
  { value: "none", label: "Kein Ton" },
];

const state: MetronomeState = {
  bpm: 120,
  beatsPerBar: 4,
  isPlaying: false,
  currentBeat: -1,
  beats: [],
};

let audioCtx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let playbackGeneration = 0;
let nextNoteTime = 0;
let nextBeatIndex = 0;
let schedulerId: number | null = null;
let flashTimeoutId: number | null = null;

/**
 * UI element references used by the application.
 */
interface UiElements {
  bpmRange: HTMLInputElement;
  bpmNumber: HTMLInputElement;
  timeSignature: HTMLSelectElement;
  beatsPerBarInput: HTMLInputElement;
  toggleBtn: HTMLButtonElement;
  toggleIcon: HTMLSpanElement;
  toggleLabel: HTMLSpanElement;
  statusText: HTMLDivElement;
  beatGrid: HTMLDivElement;
  flashLamp: HTMLDivElement;
}

let ui: UiElements | null = null;

/**
 * Returns a required DOM element by id and narrows its type.
 * @param id - The element id to look up.
 * @returns The matching DOM element.
 * @throws Error when the element does not exist or has an unexpected type.
 */
function getRequiredElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) {
    throw new Error(`Element mit id "${id}" wurde nicht gefunden.`);
  }
  return element as T;
}

/**
 * Collects and stores required UI element references.
 * @returns The collected UI elements.
 */
function getUi(): UiElements {
  if (ui !== null) {
    return ui;
  }
  ui = {
    bpmRange: getRequiredElement<HTMLInputElement>("bpm"),
    bpmNumber: getRequiredElement<HTMLInputElement>("bpmNumber"),
    timeSignature: getRequiredElement<HTMLSelectElement>("timeSignature"),
    beatsPerBarInput: getRequiredElement<HTMLInputElement>("beatsPerBar"),
    toggleBtn: getRequiredElement<HTMLButtonElement>("toggleBtn"),
    toggleIcon: getRequiredElement<HTMLSpanElement>("toggleIcon"),
    toggleLabel: getRequiredElement<HTMLSpanElement>("toggleLabel"),
    statusText: getRequiredElement<HTMLDivElement>("statusText"),
    beatGrid: getRequiredElement<HTMLDivElement>("beatGrid"),
    flashLamp: getRequiredElement<HTMLDivElement>("flashLamp"),
  };
  return ui;
}

/**
 * Clamps a numeric value to an inclusive range.
 * @param value - The value to clamp.
 * @param min - The minimum allowed value.
 * @param max - The maximum allowed value.
 * @returns The clamped value.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Creates the default configuration for a beat index.
 * @param index - The zero-based beat index.
 * @returns The default beat configuration.
 */
function defaultConfigFor(index: number): BeatConfig {
  if (index === 0) {
    return { sound: "beep", flash: false };
  }
  return { sound: "beep", flash: false };
}

/**
 * Builds a beat configuration array, preserving existing configs where possible.
 * @param count - The desired number of beats.
 * @param previous - The previous beat configurations to reuse.
 * @returns A new beat configuration array of the requested length.
 */
function buildBeats(
  count: number,
  previous: readonly BeatConfig[],
): BeatConfig[] {
  const next: BeatConfig[] = [];
  for (let i = 0; i < count; i += 1) {
    const existing = previous[i];
    if (existing) {
      next.push({ sound: existing.sound, flash: existing.flash });
    } else {
      next.push(defaultConfigFor(i));
    }
  }
  return next;
}

/**
 * Returns the default 4/4 configuration matching the example from the requirements.
 * @returns The default 4-beat configuration.
 */
function defaultFourFourBeats(): BeatConfig[] {
  return [
    { sound: "beep", flash: false },
    { sound: "none", flash: true },
    { sound: "beep", flash: false },
    { sound: "none", flash: true },
  ];
}

/**
 * Resolves the AudioContext constructor, falling back to the WebKit-prefixed
 * variant required by older iOS Safari versions.
 * @returns The AudioContext constructor to use.
 * @throws Error when the browser offers no AudioContext implementation.
 */
function getAudioContextCtor(): typeof AudioContext {
  const legacyWindow = window as Window & {
    webkitAudioContext?: typeof AudioContext;
  };
  const ctor = window.AudioContext ?? legacyWindow.webkitAudioContext;
  if (ctor === undefined) {
    throw new Error("Web Audio API wird von diesem Browser nicht unterstützt.");
  }
  return ctor;
}

/**
 * Ensures the Web Audio context exists and is running.
 * @returns A promise that resolves when audio is ready to use.
 */
async function ensureAudio(): Promise<AudioContext> {
  if (audioCtx === null) {
    const Ctor = getAudioContextCtor();
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }
  return audioCtx;
}

/**
 * Mutes the master gain so that notes already scheduled but not yet played
 * stay silent, and currently sounding notes fade out without a click.
 * @returns Nothing.
 */
function muteScheduledAudio(): void {
  if (audioCtx === null || masterGain === null) {
    return;
  }
  const now = audioCtx.currentTime;
  masterGain.gain.cancelScheduledValues(now);
  masterGain.gain.setValueAtTime(masterGain.gain.value, now);
  masterGain.gain.linearRampToValueAtTime(0, now + 0.02);
}

/**
 * Plays a metronome sound at a scheduled audio time.
 * @param sound - The sound type to play.
 * @param time - The audio context time at which to play the sound.
 * @returns Nothing.
 */
function playSound(sound: SoundType, time: number): void {
  if (audioCtx === null || masterGain === null || sound === "none") {
    return;
  }

  const oscillator = audioCtx.createOscillator();
  const gainNode = audioCtx.createGain();
  oscillator.connect(gainNode);
  gainNode.connect(masterGain);

  const settings: Record<
    Exclude<SoundType, "none">,
    { freq: number; duration: number; volume: number; type: OscillatorType }
  > = {
    accent: { freq: 1600, duration: 0.05, volume: 0.9, type: "square" },
    beep: { freq: 1000, duration: 0.05, volume: 0.7, type: "sine" },
    click: { freq: 2200, duration: 0.015, volume: 0.45, type: "triangle" },
  };

  const config = settings[sound];
  oscillator.type = config.type;
  oscillator.frequency.setValueAtTime(config.freq, time);

  gainNode.gain.setValueAtTime(0.0001, time);
  gainNode.gain.exponentialRampToValueAtTime(config.volume, time + 0.001);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, time + config.duration);

  oscillator.start(time);
  oscillator.stop(time + config.duration + 0.01);
}

/**
 * Calculates the duration of one beat in seconds.
 * @returns The beat duration in seconds.
 */
function secondsPerBeat(): number {
  return 60 / state.bpm;
}

/**
 * Triggers the round flash indicator for a short duration.
 * @returns Nothing.
 */
function triggerFlash(): void {
  getUi().flashLamp.classList.add("on");
  if (flashTimeoutId !== null) {
    window.clearTimeout(flashTimeoutId);
  }
  flashTimeoutId = window.setTimeout(() => {
    getUi().flashLamp.classList.remove("on");
    flashTimeoutId = null;
  }, 100);
}

/**
 * Updates the UI to reflect the currently active beat.
 * @param index - The zero-based beat index to mark as active.
 * @param flash - Whether the beat should show a flash highlight.
 * @returns Nothing.
 */
function setCurrentBeat(index: number, flash: boolean): void {
  const cards = getUi().beatGrid.querySelectorAll<HTMLElement>(".beat-card");
  cards.forEach((card, cardIndex) => {
    const isActive = cardIndex === index;
    card.classList.toggle("active", isActive);
    card.classList.toggle("flash-active", isActive && flash);
  });
  state.currentBeat = index;

  if (flash) {
    triggerFlash();
  }
}

/**
 * Clears the active beat highlight and any pending flash.
 * @returns Nothing.
 */
function clearCurrentBeat(): void {
  state.currentBeat = -1;
  const cards = getUi().beatGrid.querySelectorAll<HTMLElement>(".beat-card");
  cards.forEach((card) => {
    card.classList.remove("active", "flash-active");
  });
  getUi().flashLamp.classList.remove("on");
  if (flashTimeoutId !== null) {
    window.clearTimeout(flashTimeoutId);
    flashTimeoutId = null;
  }
}

/**
 * Schedules a beat's audio and its synchronized visual update.
 * @param beatIndex - The zero-based index of the beat to schedule.
 * @param time - The audio context time at which the beat should occur.
 * @returns Nothing.
 */
function scheduleNote(beatIndex: number, time: number): void {
  const config = state.beats[beatIndex];
  const beatConfig: BeatConfig = config ?? { sound: "none", flash: false };
  const generation = playbackGeneration;
  playSound(beatConfig.sound, time);

  if (audioCtx === null) {
    return;
  }

  const delayMs = Math.max(0, (time - audioCtx.currentTime) * 1000);
  window.setTimeout(() => {
    if (!state.isPlaying || generation !== playbackGeneration) {
      return;
    }
    setCurrentBeat(beatIndex, beatConfig.flash);
  }, delayMs);
}

/**
 * Schedules upcoming notes within the lookahead window.
 * @returns Nothing.
 */
function scheduler(): void {
  if (audioCtx === null) {
    return;
  }
  if (nextNoteTime < audioCtx.currentTime) {
    nextNoteTime = audioCtx.currentTime + RESYNC_DELAY_SECONDS;
  }
  while (nextNoteTime < audioCtx.currentTime + SCHEDULE_AHEAD_SECONDS) {
    scheduleNote(nextBeatIndex, nextNoteTime);
    nextNoteTime += secondsPerBeat();
    nextBeatIndex = (nextBeatIndex + 1) % state.beatsPerBar;
  }
}

/**
 * Synchronizes the BPM inputs with the current state.
 * @returns Nothing.
 */
function syncBpmUi(): void {
  getUi().bpmRange.value = String(state.bpm);
  getUi().bpmNumber.value = String(state.bpm);
}

/**
 * Updates the BPM value from user input. UI inputs are synced by the callers
 * so that the element the user is currently typing in is not overwritten.
 * @param value - The raw input value.
 * @returns Nothing.
 */
function setBpm(value: string | number): void {
  const numeric = typeof value === "number" ? value : Number(value);
  const safeValue = Number.isFinite(numeric) ? numeric : state.bpm;
  state.bpm = clamp(Math.round(safeValue), MIN_BPM, MAX_BPM);
}

/**
 * Synchronizes the time signature select with the current beat count.
 * @returns Nothing.
 */
function syncTimeSignatureSelect(): void {
  const match = Array.from(getUi().timeSignature.options).find((option) => {
    const numerator = Number.parseInt(option.value, 10);
    return numerator === state.beatsPerBar;
  });

  const existingCustom = getUi().timeSignature.querySelector(
    'option[data-custom="1"]',
  );
  if (existingCustom) {
    existingCustom.remove();
  }

  if (match) {
    getUi().timeSignature.value = match.value;
    return;
  }

  const option = document.createElement("option");
  option.value = String(state.beatsPerBar);
  option.textContent = `${state.beatsPerBar} Schläge (benutzerdefiniert)`;
  option.dataset.custom = "1";
  getUi().timeSignature.appendChild(option);
  getUi().timeSignature.value = option.value;
}

/**
 * Synchronizes the beats-per-bar input and time signature with state.
 * @returns Nothing.
 */
function syncBeatsPerBarUi(): void {
  getUi().beatsPerBarInput.value = String(state.beatsPerBar);
  syncTimeSignatureSelect();
}

/**
 * Updates the beats-per-bar value and rebuilds the beat grid.
 * @param value - The raw input value.
 * @returns Nothing.
 */
function setBeatsPerBar(value: string | number): void {
  const numeric = typeof value === "number" ? value : Number(value);
  const safeValue = Number.isFinite(numeric) ? numeric : state.beatsPerBar;
  const nextCount = clamp(Math.round(safeValue), MIN_BEATS, MAX_BEATS);
  state.beatsPerBar = nextCount;
  state.beats = buildBeats(nextCount, state.beats);
  if (nextBeatIndex >= nextCount) {
    nextBeatIndex = 0;
  }
  syncBeatsPerBarUi();
  renderBeatGrid();
}

/**
 * Synchronizes transport controls and status text with the current state.
 * @returns Nothing.
 */
function syncTransportUi(): void {
  getUi().toggleBtn.classList.toggle("playing", state.isPlaying);
  getUi().toggleIcon.textContent = state.isPlaying ? "■" : "▶";
  getUi().toggleLabel.textContent = state.isPlaying ? "Stop" : "Start";
  getUi().statusText.textContent = state.isPlaying
    ? `Läuft · ${state.bpm} BPM · ${state.beatsPerBar} Schläge`
    : "Bereit";
}

/**
 * Renders the per-beat configuration cards.
 * @returns Nothing.
 */
function renderBeatGrid(): void {
  getUi().beatGrid.innerHTML = "";

  state.beats.forEach((config, index) => {
    const card = document.createElement("div");
    card.className = "beat-card";
    card.dataset.index = String(index);

    const top = document.createElement("div");
    top.className = "beat-top";

    const num = document.createElement("span");
    num.className = "beat-num";
    num.textContent = String(index + 1);

    const label = document.createElement("span");
    label.className = "beat-label";
    label.textContent = `Schlag ${index + 1}`;

    top.append(num, label);

    const soundField = document.createElement("div");
    soundField.className = "field";

    const soundLabel = document.createElement("label");
    const soundId = `sound-${index}`;
    soundLabel.htmlFor = soundId;
    soundLabel.textContent = "Ton";

    const soundSelect = document.createElement("select");
    soundSelect.id = soundId;
    SOUND_OPTIONS.forEach((option) => {
      const optionElement = document.createElement("option");
      optionElement.value = option.value;
      optionElement.textContent = option.label;
      optionElement.selected = option.value === config.sound;
      soundSelect.appendChild(optionElement);
    });
    soundSelect.addEventListener("change", () => {
      const selected = soundSelect.value;
      if (isSoundType(selected)) {
        const beat = state.beats[index];
        if (beat) {
          beat.sound = selected;
        }
      }
    });

    soundField.append(soundLabel, soundSelect);

    const flashRow = document.createElement("div");
    flashRow.className = "toggle-row";

    const flashText = document.createElement("span");
    flashText.textContent = "Blitzlicht";

    const flashLabel = document.createElement("label");
    flashLabel.className = "switch";

    const flashInput = document.createElement("input");
    flashInput.type = "checkbox";
    flashInput.checked = config.flash;
    flashInput.setAttribute("aria-label", `Blitzlicht für Schlag ${index + 1}`);
    flashInput.addEventListener("change", () => {
      const beat = state.beats[index];
      if (beat) {
        beat.flash = flashInput.checked;
      }
    });

    const slider = document.createElement("span");
    slider.className = "slider";
    flashLabel.append(flashInput, slider);
    flashRow.append(flashText, flashLabel);

    card.append(top, soundField, flashRow);
    getUi().beatGrid.appendChild(card);
  });
}

/**
 * Checks whether a string is a supported sound type.
 * @param value - The value to validate.
 * @returns True when the value is a valid sound type.
 */
function isSoundType(value: string): value is SoundType {
  return (
    value === "accent" ||
    value === "beep" ||
    value === "click" ||
    value === "none"
  );
}

/**
 * Starts metronome playback and audio scheduling.
 * @returns A promise that resolves when playback has started.
 */
async function start(): Promise<void> {
  const context = await ensureAudio();
  playbackGeneration += 1;
  state.isPlaying = true;
  if (masterGain !== null) {
    masterGain.disconnect();
  }
  masterGain = context.createGain();
  masterGain.gain.value = 1;
  masterGain.connect(context.destination);
  nextBeatIndex = 0;
  nextNoteTime = context.currentTime + RESYNC_DELAY_SECONDS;
  scheduler();
  schedulerId = window.setInterval(scheduler, LOOKAHEAD_MS);
  syncTransportUi();
}

/**
 * Stops metronome playback and clears scheduled updates.
 * @returns Nothing.
 */
function stop(): void {
  state.isPlaying = false;
  playbackGeneration += 1;
  if (schedulerId !== null) {
    window.clearInterval(schedulerId);
    schedulerId = null;
  }
  muteScheduledAudio();
  clearCurrentBeat();
  syncTransportUi();
}

/**
 * Toggles metronome playback.
 * @returns Nothing.
 */
function toggle(): void {
  if (state.isPlaying) {
    stop();
    return;
  }
  start().catch((error: unknown) => {
    console.error("Audio konnte nicht gestartet werden:", error);
    getUi().statusText.textContent = "Audio nicht verfügbar";
  });
}

/**
 * Handles changes from the time signature select.
 * @param event - The change event from the select element.
 * @returns Nothing.
 */
function handleTimeSignatureChange(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) {
    return;
  }
  const numerator = Number.parseInt(target.value, 10);
  if (Number.isFinite(numerator) && numerator > 0) {
    setBeatsPerBar(numerator);
    if (state.isPlaying) {
      syncTransportUi();
    }
  }
}

/**
 * Handles BPM range input changes.
 * @param event - The input event from the range element.
 * @returns Nothing.
 */
function handleBpmRangeInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }
  setBpm(target.value);
  getUi().bpmNumber.value = String(state.bpm);
  if (state.isPlaying) {
    syncTransportUi();
  }
}

/**
 * Handles BPM numeric input changes.
 * @param event - The input event from the number element.
 * @returns Nothing.
 */
function handleBpmNumberInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }
  if (target.value === "") {
    return;
  }
  setBpm(target.value);
  getUi().bpmRange.value = String(state.bpm);
  if (state.isPlaying) {
    syncTransportUi();
  }
}

/**
 * Handles beats-per-bar input changes.
 * @param event - The input event from the number element.
 * @returns Nothing.
 */
function handleBeatsPerBarInput(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) {
    return;
  }
  if (target.value === "") {
    return;
  }
  setBeatsPerBar(target.value);
  if (state.isPlaying) {
    syncTransportUi();
  }
}

/**
 * Handles global key presses for transport shortcuts.
 * @param event - The keyboard event.
 * @returns Nothing.
 */
function handleKeyDown(event: KeyboardEvent): void {
  if (event.code !== "Space" && event.key !== " ") {
    return;
  }
  const target = event.target;
  if (target instanceof HTMLElement) {
    const tag = target.tagName.toLowerCase();
    if (
      tag === "input" ||
      tag === "select" ||
      tag === "textarea" ||
      tag === "button" ||
      target.isContentEditable
    ) {
      return;
    }
  }
  event.preventDefault();
  toggle();
}

/**
 * Registers UI event handlers.
 * @returns Nothing.
 */
function bindEvents(): void {
  getUi().bpmRange.addEventListener("input", handleBpmRangeInput);
  getUi().bpmNumber.addEventListener("input", handleBpmNumberInput);
  getUi().bpmNumber.addEventListener("blur", () => {
    syncBpmUi();
  });

  getUi().timeSignature.addEventListener("change", handleTimeSignatureChange);
  getUi().beatsPerBarInput.addEventListener("input", handleBeatsPerBarInput);
  getUi().beatsPerBarInput.addEventListener("blur", () => {
    syncBeatsPerBarUi();
  });

  getUi().toggleBtn.addEventListener("click", toggle);
  document.addEventListener("keydown", handleKeyDown);
}

/**
 * Registers the service worker for offline support in production builds.
 * @returns Nothing.
 */
function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || !import.meta.env.PROD) {
    return;
  }
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error: unknown) => {
      console.error("Service Worker konnte nicht registriert werden:", error);
    });
  });
}

/**
 * Initializes application state and renders the UI.
 * @returns Nothing.
 */
function init(): void {
  state.beatsPerBar = 4;
  state.bpm = 120;
  state.beats = defaultFourFourBeats();
  syncBpmUi();
  syncBeatsPerBarUi();
  syncTransportUi();
  renderBeatGrid();
  bindEvents();
  registerServiceWorker();
}

/**
 * Boots the application when the expected DOM is present.
 * @returns Nothing.
 */
function boot(): void {
  if (document.getElementById("bpm") === null) {
    return;
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
}

boot();
