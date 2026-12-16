// Звуковой эффект входа INFINEGO
export const INTRO_SOUND_URL = "/assets/aistudio/wb_music_7d53ca08.mp3";

let preloadedIntroAudio: HTMLAudioElement | null = null;

function getIntroAudio(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (!preloadedIntroAudio) {
    preloadedIntroAudio = new Audio(INTRO_SOUND_URL);
    preloadedIntroAudio.preload = "auto";
    preloadedIntroAudio.volume = 0.85;
  }
  return preloadedIntroAudio;
}

// Предзагружаем звук при инициализации на экране CLICK TO ACCESS
if (typeof window !== "undefined") {
  getIntroAudio();
}

export function playIntroSound() {
  try {
    const audio = getIntroAudio();
    if (!audio) {
      playSynthesizedIntroSound();
      return;
    }

    audio.currentTime = 0;
    audio.volume = 0.85;
    const playPromise = audio.play();

    if (playPromise !== undefined) {
      playPromise.catch(() => {
        playSynthesizedIntroSound();
      });
    }
  } catch {
    playSynthesizedIntroSound();
  }
}

// Кинематографичный синтез: низкочастотный глубокий бас-импульс с металлическим затуханием
function playSynthesizedIntroSound() {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const now = ctx.currentTime;

    // 1. Осциллятор для глубокого баса (sub-bass drop)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.6);

    gain.gain.setValueAtTime(0.7, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.85);

    // 2. Дополнительный щелчок/глитч (punch click)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();

    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(380, now);
    osc2.frequency.exponentialRampToValueAtTime(60, now + 0.15);

    gain2.gain.setValueAtTime(0.3, now);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    osc2.connect(gain2);
    gain2.connect(ctx.destination);

    osc2.start(now);
    osc2.stop(now + 0.25);
  } catch {
    // Тихо игнорируем, если контекст заблокирован
  }
}
