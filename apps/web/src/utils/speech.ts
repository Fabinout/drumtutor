/** Synthèse vocale des conseils du coach (optionnelle, voix française si dispo). */
const SPEAK_KEY = "laurent:speak";

/** Préférence « lire les conseils à voix haute » (désactivée par défaut). */
export function loadSpeakPref(): boolean {
  try {
    return localStorage.getItem(SPEAK_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveSpeakPref(enabled: boolean): void {
  try {
    if (enabled) localStorage.setItem(SPEAK_KEY, "1");
    else localStorage.removeItem(SPEAK_KEY);
  } catch {
    // stockage indisponible : la préférence n'est pas conservée
  }
}

/** Lit un texte en français ; sans effet si la synthèse vocale est indisponible. */
export function speakText(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const french = synth
      .getVoices()
      .find((voice) => voice.lang.toLowerCase().startsWith("fr"));
    if (french) {
      utterance.voice = french;
      utterance.lang = french.lang;
    } else {
      utterance.lang = "fr-FR";
    }
    synth.speak(utterance);
  } catch {
    // synthèse indisponible : on ignore
  }
}
