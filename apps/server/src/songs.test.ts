import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SongLibrary, parseSongPath } from "./songs.ts";

describe("parseSongPath", () => {
  it("déduit artiste et titre de la clé USB", () => {
    expect(parseSongPath("g/green_day_1368/green-day_21-guns-official-1910535.gpx")).toEqual({
      path: "g/green_day_1368/green-day_21-guns-official-1910535.gpx",
      artist: "Green Day",
      title: "21 Guns",
      format: "gpx",
    });
    expect(parseSongPath("a/acdc_2025/acdc_back-in-black-official-1916243.gpx").title).toBe("Back In Black");
  });

  it("garde le nom de fichier quand il ne suit pas la convention", () => {
    const song = parseSongPath("Mon morceau.gp5");
    expect(song.title).toBe("Mon Morceau");
    expect(song.artist).toBe("Inconnu");
  });
});

async function makeLibrary() {
  const root = await mkdtemp(join(tmpdir(), "laurent-songs-"));
  await mkdir(join(root, "r", "ramones_12"), { recursive: true });
  await writeFile(join(root, "r", "ramones_12", "ramones_blitzkrieg-bop-official-1.gpx"), "x");
  await writeFile(join(root, "r", "ramones_12", "._ramones_blitzkrieg-bop-official-1.gpx"), "x");
  await writeFile(join(root, "r", "ramones_12", "notes.txt"), "x");
  await writeFile(join(root, "secret.txt"), "x");
  return root;
}

describe("SongLibrary", () => {
  it("indexe les fichiers Guitar Pro et ignore le reste", async () => {
    const lib = new SongLibrary(await makeLibrary());
    await lib.scan();
    expect(lib.count).toBe(1);
    expect(lib.search("ramones blitz", 10).songs[0].title).toBe("Blitzkrieg Bop");
    expect(lib.search("metallica", 10).total).toBe(0);
  });

  it("refuse les chemins qui sortent de la bibliothèque", async () => {
    const root = await makeLibrary();
    const lib = new SongLibrary(join(root, "r"));
    expect(await lib.resolveFile("ramones_12/ramones_blitzkrieg-bop-official-1.gpx")).not.toBeNull();
    expect(await lib.resolveFile("../secret.txt")).toBeNull();
    expect(await lib.resolveFile("../r/ramones_12/../../secret.gpx")).toBeNull();
    expect(await lib.resolveFile("ramones_12/notes.txt")).toBeNull();
  });

  it("répond vide si le dossier est absent (clé débranchée)", async () => {
    const lib = new SongLibrary("/dossier/inexistant");
    expect(await lib.available()).toBe(false);
    await lib.scan();
    expect(lib.count).toBe(0);
  });
});
