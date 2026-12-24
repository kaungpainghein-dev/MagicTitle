import path from 'path';
import fs from 'fs';
import { MODEL_PROFILES, getModelsPath } from '../config.js';

let activeModelId = 'small-en'; // Default active model if available, or null

const DEFAULT_FALLBACK_PROFILE = {
  threads: parseInt(process.env.WHISPER_THREADS || '6', 10),
  beamSize: 2,
  bestOf: 2,
  flashAttention: false,
  noFallback: false,
  maxContext: 128,
  noSpeechThreshold: 0.70,
  audioFilter: 'highpass=f=80,lowpass=f=7500,dynaudnorm',
};

function discoverExtraModels(modelsDir) {
  if (!fs.existsSync(modelsDir)) return [];
  const knownFiles = new Set(
    Object.values(MODEL_PROFILES).map(p => p.fileName).filter(Boolean)
  );
  try {
    return fs.readdirSync(modelsDir)
      .filter(f => f.endsWith('.bin') && !f.startsWith('ggml-silero-') && !knownFiles.has(f))
      .map(fileName => {
        const fullPath = path.join(modelsDir, fileName);
        const id = `local:${fileName}`;
        return {
          ...DEFAULT_FALLBACK_PROFILE,
          id,
          displayName: fileName.replace(/\.bin$/i, ''),
          fileName,
          fullPath,
          isCustomLocal: true,
          description: 'Downloaded local Whisper model (default profile)',
        };
      });
  } catch {
    return [];
  }
}

function findProfileById(modelId) {
  if (MODEL_PROFILES[modelId]) return MODEL_PROFILES[modelId];
  if (modelId?.startsWith('local:')) {
    const fileName = modelId.slice('local:'.length);
    return {
      ...DEFAULT_FALLBACK_PROFILE,
      id: modelId,
      displayName: fileName.replace(/\.bin$/i, ''),
      fileName,
      isCustomLocal: true,
      description: 'Downloaded local Whisper model (default profile)',
    };
  }
  return null;
}

// Dynamically initialize active model: prioritize 'small-en', check optional preferred env, otherwise pick first available profile on disk
export function initDefaultActiveModel() {
  const modelsDir = getModelsPath();

  // 1. Optional preferred model from environment (e.g. DEFAULT_WHISPER_MODEL)
  const preferredId = process.env.DEFAULT_WHISPER_MODEL;
  if (preferredId && MODEL_PROFILES[preferredId]) {
    if (MODEL_PROFILES[preferredId].fileName) {
      const candidatePath = path.join(modelsDir, MODEL_PROFILES[preferredId].fileName);
      if (fs.existsSync(candidatePath)) {
        activeModelId = preferredId;
        return;
      }
    } else if (MODEL_PROFILES[preferredId].isCloud && process.env.GROQ_API_KEY) {
      activeModelId = preferredId;
      return;
    }
  }

  // 2. Default to 'small-en' if present on disk
  if (MODEL_PROFILES['small-en']?.fileName) {
    const smallEnPath = path.join(modelsDir, MODEL_PROFILES['small-en'].fileName);
    if (fs.existsSync(smallEnPath)) {
      activeModelId = 'small-en';
      return;
    }
  }

  // 3. Dynamically pick the first model in MODEL_PROFILES whose file exists on disk
  const firstAvailable = Object.values(MODEL_PROFILES).find(profile => {
    if (!profile?.fileName) return false;
    return fs.existsSync(path.join(modelsDir, profile.fileName));
  });

  if (firstAvailable) {
    activeModelId = firstAvailable.id;
    return;
  }

  // 4. Pick first extra downloaded .bin model
  const extras = discoverExtraModels(modelsDir);
  if (extras.length > 0) {
    activeModelId = extras[0].id;
    return;
  }

  // 5. Fallback to Groq Cloud if API key is configured
  if (process.env.GROQ_API_KEY && MODEL_PROFILES['groq-cloud-turbo']) {
    activeModelId = 'groq-cloud-turbo';
    return;
  }

  activeModelId = null;
}

initDefaultActiveModel();

/**
 * Returns all defined model profiles enriched with their disk availability and active status.
 * @returns {Array<object>}
 */
export function getAvailableModels() {
  const modelsDir = getModelsPath();
  const baseModels = Object.values(MODEL_PROFILES).map(profile => {
    if (profile.isCloud) {
      return {
        ...profile,
        fullPath: 'Groq Cloud API',
        isAvailable: Boolean(process.env.GROQ_API_KEY),
        sizeMb: 'Cloud',
        isActive: activeModelId === profile.id,
      };
    }
    const fullPath = profile.fileName ? path.join(modelsDir, profile.fileName) : null;
    const exists = fullPath ? fs.existsSync(fullPath) : false;
    let sizeMb = null;
    if (exists) {
      try {
        const stats = fs.statSync(fullPath);
        sizeMb = (stats.size / (1024 * 1024)).toFixed(1);
      } catch {}
    }
    const isActive = activeModelId === profile.id;
    return {
      ...profile,
      fullPath,
      isAvailable: exists,
      sizeMb,
      isActive,
    };
  });

  const extraModels = discoverExtraModels(modelsDir).map(profile => {
    let sizeMb = null;
    try {
      const stats = fs.statSync(profile.fullPath);
      sizeMb = (stats.size / (1024 * 1024)).toFixed(1);
    } catch {}
    return {
      ...profile,
      isAvailable: true,
      sizeMb,
      isActive: activeModelId === profile.id,
    };
  });

  return [...baseModels, ...extraModels];
}

/**
 * Checks if a model is currently active.
 * @returns {boolean}
 */
export function isModelActive() {
  if (!activeModelId) return false;
  const profile = findProfileById(activeModelId);
  if (!profile) return false;
  if (profile.isCloud) return Boolean(process.env.GROQ_API_KEY);
  const modelsDir = getModelsPath();
  return profile.fileName ? fs.existsSync(path.join(modelsDir, profile.fileName)) : false;
}

/**
 * Gets the profile of the currently active model, or null if none is active.
 * @returns {object|null}
 */
export function getActiveModel() {
  if (!activeModelId) return null;
  const profile = findProfileById(activeModelId);
  if (!profile) return null;
  if (profile.isCloud) {
    return { ...profile, fullPath: 'Groq Cloud API' };
  }
  const modelsDir = getModelsPath();
  const fullPath = profile.fileName ? path.join(modelsDir, profile.fileName) : null;
  if (!fullPath || !fs.existsSync(fullPath)) return null;
  return {
    ...profile,
    fullPath,
  };
}

/**
 * Sets the active model.
 * @param {string} modelId
 * @returns {object} Activated model profile
 */
export function setActiveModel(modelId) {
  const profile = findProfileById(modelId);
  if (!profile) {
    throw new Error(`Unknown model ID: "${modelId}".`);
  }
  if (profile.isCloud) {
    if (!process.env.GROQ_API_KEY) {
      throw new Error('GROQ_API_KEY secret not found. Configure it in Setup or .env.');
    }
    activeModelId = modelId;
    return { ...profile, fullPath: 'Groq Cloud API' };
  }
  const modelsDir = getModelsPath();
  const fullPath = profile.fileName ? path.join(modelsDir, profile.fileName) : null;
  if (!fullPath || !fs.existsSync(fullPath)) {
    throw new Error(`Model file "${profile.fileName}" not found in "${modelsDir}".`);
  }
  activeModelId = modelId;
  return { ...profile, fullPath };
}

/**
 * Deactivates the currently active model.
 */
export function deactivateModel() {
  activeModelId = null;
}
