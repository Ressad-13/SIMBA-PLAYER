/**
 * SIMBA SOUND INTELLIGENCE
 * Adaptive track-by-track audio processing engine.
 *
 * Uses the existing Web Audio API audio graph.
 * Do not create a second MediaElementAudioSourceNode
 * for an audio element already connected to the player.
 */

export class SimbaSoundIntelligence {
  constructor(audioContext, inputNode, options = {}) {
    if (!audioContext || !inputNode) {
      throw new Error("SIMBA: AudioContext and inputNode are required.");
    }

    this.context = audioContext;
    this.input = inputNode;

    this.mode = "AUTO";
    this.trackId = null;
    this.analysis = null;
    this.enabled = true;
    this.adaptationEnabled = true;
    this.lastAdaptation = 0;

    this.storageKey = "simba:sound-intelligence:v1";
    this.onAnalysis = options.onAnalysis || (() => {});
    this.onProfile = options.onProfile || (() => {});

    this.createAudioGraph();
    this.loadSettings();
    this.startAnalysis();
  }

  createAudioGraph() {
    const ctx = this.context;

    // Input analysis
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 8192;
    this.analyser.smoothingTimeConstant = 0.75;

    // Original signal path
    this.dryGain = ctx.createGain();
    this.dryGain.gain.value = 0;

    // Processing chain
    this.lowShelf = ctx.createBiquadFilter();
    this.lowShelf.type = "lowshelf";
    this.lowShelf.frequency.value = 90;

    this.bass = ctx.createBiquadFilter();
    this.bass.type = "peaking";
    this.bass.frequency.value = 120;
    this.bass.Q.value = 0.8;

    this.lowMid = ctx.createBiquadFilter();
    this.lowMid.type = "peaking";
    this.lowMid.frequency.value = 300;
    this.lowMid.Q.value = 0.9;

    this.presence = ctx.createBiquadFilter();
    this.presence.type = "peaking";
    this.presence.frequency.value = 3000;
    this.presence.Q.value = 0.9;

    this.highShelf = ctx.createBiquadFilter();
    this.highShelf.type = "highshelf";
    this.highShelf.frequency.value = 10000;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -8;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 2;
    this.compressor.attack.value = 0.015;
    this.compressor.release.value = 0.18;

    this.wetGain = ctx.createGain();
    this.wetGain.gain.value = 1;

    this.output = ctx.createGain();
    this.output.gain.value = 1;

    // Connect original and processed paths
    this.input.connect(this.analyser);

    this.analyser.connect(this.dryGain);
    this.dryGain.connect(this.output);

    this.analyser.connect(this.lowShelf);
    this.lowShelf.connect(this.bass);
    this.bass.connect(this.lowMid);
    this.lowMid.connect(this.presence);
    this.presence.connect(this.highShelf);
    this.highShelf.connect(this.compressor);
    this.compressor.connect(this.wetGain);
    this.wetGain.connect(this.output);

    this.output.connect(ctx.destination);
  }

  setTrack(trackId) {
    if (!trackId) return;

    this.trackId = String(trackId);
    this.analysis = null;

    const saved = this.getSavedProfile(this.trackId);

    if (saved?.settings) {
      this.applySettings(saved.settings);
      this.onProfile(saved);
    } else {
      this.resetEQ();
    }
  }

  getFrequencyData() {
    const data = new Float32Array(this.analyser.frequencyBinCount);
    this.analyser.getFloatFrequencyData(data);
    return data;
  }

  getBandEnergy(data, minHz, maxHz) {
    const nyquist = this.context.sampleRate / 2;
    const binWidth = nyquist / data.length;

    const start = Math.max(0, Math.floor(minHz / binWidth));
    const end = Math.min(
      data.length - 1,
      Math.ceil(maxHz / binWidth)
    );

    let total = 0;
    let count = 0;

    for (let i = start; i <= end; i++) {
      const db = data[i];

      if (Number.isFinite(db) && db > -120) {
        total += Math.pow(10, db / 10);
        count++;
      }
    }

    return count ? 10 * Math.log10(total / count) : -120;
  }

  analyze() {
    const data = this.getFrequencyData();

    const bands = {
      subBass: this.getBandEnergy(data, 20, 60),
      bass: this.getBandEnergy(data, 60, 250),
      lowMids: this.getBandEnergy(data, 250, 500),
      mids: this.getBandEnergy(data, 500, 2000),
      presence: this.getBandEnergy(data, 2000, 6000),
      treble: this.getBandEnergy(data, 6000, 16000)
    };

    const values = Object.values(bands);
    const average = values.reduce((a, b) => a + b, 0) / values.length;

    const result = {
      trackId: this.trackId,
      timestamp: Date.now(),
      bands,
      average,
      recommendations: this.getRecommendations(bands)
    };

    this.analysis = result;
    this.onAnalysis(result);

    return result;
  }

  getRecommendations(bands) {
    const recommendations = [];

    if (bands.bass < bands.mids - 9) {
      recommendations.push("BASS_BALANCE");
    }

    if (bands.presence < bands.mids - 8) {
      recommendations.push("VOCAL_PRESENCE");
    }

    if (bands.treble > bands.mids + 8) {
      recommendations.push("TREBLE_CONTROL");
    }

    if (bands.lowMids > bands.mids + 7) {
      recommendations.push("LOW_MID_CONTROL");
    }

    if (recommendations.length === 0) {
      recommendations.push("PRESERVE_ORIGINAL");
    }

    return recommendations;
  }

  adapt() {
    if (
      !this.enabled ||
      !this.adaptationEnabled ||
      this.mode !== "AUTO" ||
      !this.trackId
    ) return;

    const now = performance.now();

    if (now - this.lastAdaptation < 1500) return;
    this.lastAdaptation = now;

    const result = this.analyze();
    const b = result.bands;

    // Conservative corrections only.
    const settings = {
      lowShelf: 0,
      bass: 0,
      lowMid: 0,
      presence: 0,
      highShelf: 0
    };

    const bassDifference = b.mids - b.bass;

    if (bassDifference > 9) {
      settings.bass = Math.min(2.0, (bassDifference - 9) * 0.18);
    }

    const vocalDifference = b.mids - b.presence;

    if (vocalDifference > 8) {
      settings.presence = Math.min(1.5, (vocalDifference - 8) * 0.15);
    }

    const trebleDifference = b.treble - b.mids;

    if (trebleDifference > 8) {
      settings.highShelf = -Math.min(2.0, (trebleDifference - 8) * 0.18);
    }

    const lowMidDifference = b.lowMids - b.mids;

    if (lowMidDifference > 7) {
      settings.lowMid = -Math.min(1.5, (lowMidDifference - 7) * 0.15);
    }

    this.applySettings(settings);
    this.saveProfile();
  }

  applySettings(settings = {}) {
    const now = this.context.currentTime;
    const ramp = 0.35;

    const map = {
      lowShelf: this.lowShelf,
      bass: this.bass,
      lowMid: this.lowMid,
      presence: this.presence,
      highShelf: this.highShelf
    };

    for (const [key, node] of Object.entries(map)) {
      const value = Number(settings[key] ?? 0);
      const safeValue = Math.max(-3, Math.min(3, value));

      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(safeValue, now, ramp);
    }
  }

  setMode(mode) {
    const allowed = ["ORIGINAL", "AUTO", "HYBRID", "MANUAL"];

    if (!allowed.includes(mode)) {
      throw new Error("SIMBA: Invalid sound mode.");
    }

    this.mode = mode;

    const now = this.context.currentTime;

    this.dryGain.gain.setTargetAtTime(
      mode === "ORIGINAL" ? 1 : 0,
      now,
      0.04
    );

    this.wetGain.gain.setTargetAtTime(
      mode === "ORIGINAL" ? 0 : 1,
      now,
      0.04
    );

    if (mode === "ORIGINAL") {
      this.saveProfile();
    } else if (mode === "AUTO") {
      this.adapt();
    }
  }

  setManualEQ(settings) {
    if (this.mode !== "MANUAL" && this.mode !== "HYBRID") {
      throw new Error("SIMBA: Select MANUAL or HYBRID mode first.");
    }

    this.applySettings(settings);
    this.saveProfile();
  }

  resetEQ() {
    this.applySettings({
      lowShelf: 0,
      bass: 0,
      lowMid: 0,
      presence: 0,
      highShelf: 0
    });
  }

  saveProfile() {
    if (!this.trackId) return;

    const profile = {
      trackId: this.trackId,
      mode: this.mode,
      settings: {
        lowShelf: this.lowShelf.gain.value,
        bass: this.bass.gain.value,
        lowMid: this.lowMid.gain.value,
        presence: this.presence.gain.value,
        highShelf: this.highShelf.gain.value
      },
      analysis: this.analysis,
      updatedAt: Date.now()
    };

    const all = this.getAllProfiles();
    all[this.trackId] = profile;

    try {
      localStorage.setItem(this.storageKey, JSON.stringify(all));
    } catch (error) {
      console.warn("SIMBA: Unable to save sound profile.", error);
    }
  }

  getAllProfiles() {
    try {
      return JSON.parse(localStorage.getItem(this.storageKey) || "{}");
    } catch {
      return {};
    }
  }

  getSavedProfile(trackId) {
    return this.getAllProfiles()[String(trackId)] || null;
  }

  loadSettings() {
    this.resetEQ();
  }

  startAnalysis() {
    const loop = () => {
      if (!this.destroyed) {
        this.adapt();
        this.animationFrame = requestAnimationFrame(loop);
      }
    };

    this.destroyed = false;
    this.animationFrame = requestAnimationFrame(loop);
  }

  getStatus() {
    return {
      mode: this.mode,
      trackId: this.trackId,
      enabled: this.enabled,
      adaptationEnabled: this.adaptationEnabled,
      analysis: this.analysis
    };
  }

  destroy() {
    this.destroyed = true;

    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
    }

    // Disconnect only nodes owned by this engine.
    [
      this.analyser,
      this.dryGain,
      this.lowShelf,
      this.bass,
      this.lowMid,
      this.presence,
      this.highShelf,
      this.compressor,
      this.wetGain,
      this.output
    ].forEach(node => {
      try { node.disconnect(); } catch {}
    });
  }
}
