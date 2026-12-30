/**
 * Bibliothèque de morceaux Guitar Pro : indexe un dossier (par défaut la clé USB
 * « Untitled ») à partir des noms de fichiers, sans les ouvrir. La lecture de la
 * partition (pistes, tempo) se fait dans le navigateur par alphaTab.
 *
 * Organisation attendue (sans obligation) : <lettre>/<artiste_id>/<artiste>_<titre>-official-<id>.gpx
 */
import { readdir, realpath, stat } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";

/** Formats que alphaTab sait lire. */
export const SONG_EXTENSIONS = [".gp", ".gpx", ".gp5", ".gp4", ".gp3"] as const;

export interface SongEntry {
  /** Chemin relatif au dossier de la bibliothèque (séparateur « / »), sert d'identifiant. */
  path: string;
  artist: string;
  title: string;
  /** Extension sans le point : gp, gpx, gp5… */
  format: string;
}

/** Met une majuscule à chaque mot (« green day » -> « Green Day »). */
function titleCase(text: string): string {
  return text.replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
}

/** Déduit l'artiste et le titre du chemin d'un fichier de la bibliothèque. */
export function parseSongPath(relPath: string): SongEntry {
  const parts = relPath.split("/");
  const file = parts[parts.length - 1];
  const ext = extname(file);
  const base = file.slice(0, file.length - ext.length);
  const folder = parts.length >= 2 ? parts[parts.length - 2] : "";

  // Dossier artiste « green_day_1368 » -> « green day ».
  const folderArtist = folder.replace(/_\d+$/, "").replace(/_/g, " ").trim();
  // Fichier « green-day_21-guns-official-1910535 » -> titre « 21 guns ».
  const underscore = base.indexOf("_");
  const rawTitle = underscore >= 0 ? base.slice(underscore + 1) : base;
  const title = rawTitle
    .replace(/-(official|ver-\d+|version-\d+)(-\d+)?$/i, "")
    .replace(/-\d{5,}$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  const fileArtist = underscore >= 0 ? base.slice(0, underscore).replace(/[-_]+/g, " ") : "";

  return {
    path: relPath,
    artist: titleCase(folderArtist || fileArtist || "Inconnu"),
    title: titleCase(title || base),
    format: ext.slice(1).toLowerCase(),
  };
}

/** Minuscules sans accents, pour la recherche. */
export function normalizeForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export interface SongSearchResult {
  total: number;
  songs: SongEntry[];
}

export class SongLibrary {
  private songs: SongEntry[] = [];
  private searchKeys: string[] = [];
  private scannedAt: string | null = null;
  private scanning: Promise<void> | null = null;

  constructor(readonly rootDir: string) {}

  get count(): number {
    return this.songs.length;
  }

  get lastScan(): string | null {
    return this.scannedAt;
  }

  /** Le dossier existe-t-il (clé branchée) ? */
  async available(): Promise<boolean> {
    try {
      return (await stat(this.rootDir)).isDirectory();
    } catch {
      return false;
    }
  }

  /** (Re)lit la liste des fichiers. Les appels simultanés partagent le même parcours. */
  scan(): Promise<void> {
    this.scanning ??= this.walkAll().finally(() => {
      this.scanning = null;
    });
    return this.scanning;
  }

  /** Lance le parcours au premier besoin seulement. */
  async ensureScanned(): Promise<void> {
    if (this.scannedAt === null) await this.scan();
  }

  private async walkAll(): Promise<void> {
    const found: SongEntry[] = [];
    if (await this.available()) await this.walk(this.rootDir, found);
    found.sort((a, b) => a.artist.localeCompare(b.artist, "fr") || a.title.localeCompare(b.title, "fr"));
    this.songs = found;
    this.searchKeys = found.map((s) => normalizeForSearch(`${s.artist} ${s.title}`));
    this.scannedAt = new Date().toISOString();
  }

  private async walk(dir: string, found: SongEntry[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return; // dossier illisible : ignoré
    }
    for (const entry of entries) {
      // Fichiers cachés et métadonnées macOS (._xxx) ou Windows.
      if (entry.name.startsWith(".") || entry.name === "System Volume Information") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.walk(full, found);
      } else if (entry.isFile() && (SONG_EXTENSIONS as readonly string[]).includes(extname(entry.name).toLowerCase())) {
        found.push(parseSongPath(relative(this.rootDir, full).split(sep).join("/")));
      }
    }
  }

  /** Recherche : tous les mots doivent apparaître dans « artiste titre ». */
  search(query: string, limit: number, offset = 0): SongSearchResult {
    const words = normalizeForSearch(query).split(/\s+/).filter(Boolean);
    const matches: SongEntry[] = [];
    let total = 0;
    for (let i = 0; i < this.songs.length; i++) {
      const key = this.searchKeys[i];
      if (words.every((w) => key.includes(w))) {
        if (total >= offset && matches.length < limit) matches.push(this.songs[i]);
        total++;
      }
    }
    return { total, songs: matches };
  }

  /**
   * Chemin absolu d'un morceau de la bibliothèque, ou null si le chemin sort du
   * dossier (« .. », lien symbolique) ou n'est pas un fichier Guitar Pro.
   */
  async resolveFile(relPath: string): Promise<string | null> {
    if (!(SONG_EXTENSIONS as readonly string[]).includes(extname(relPath).toLowerCase())) return null;
    const root = resolve(this.rootDir);
    const candidate = resolve(root, relPath);
    if (!candidate.startsWith(root + sep)) return null;
    try {
      const [realRoot, realFile] = await Promise.all([realpath(root), realpath(candidate)]);
      if (!realFile.startsWith(realRoot + sep)) return null;
      return (await stat(realFile)).isFile() ? realFile : null;
    } catch {
      return null;
    }
  }
}
