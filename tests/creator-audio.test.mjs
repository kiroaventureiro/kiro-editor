import assert from "node:assert/strict";
import { test, after } from "node:test";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const work = await mkdtemp(join(tmpdir(), "kiro-audio-unit-"));
after(() => rm(work, { recursive: true, force: true }));
const path = join(work, "creator-audio.mjs");
await build({ entryPoints: ["src/editor/creatorAudio.ts"], outfile: path, bundle: true, platform: "node", format: "esm" });
const { creatorSoundFile, CREATOR_SOUND_GROUPS, renderCreatorSound, narrationFile } = await import(pathToFileURL(path));

test("efeitos originais são diferentes, curtos, audíveis e sem pico de clipping", async () => {
  assert.ok(CREATOR_SOUND_GROUPS.length >= 3);
  const sounds = CREATOR_SOUND_GROUPS.flatMap(group => group.sounds);
  const unique = new Set();
  for (const sound of sounds) {
    const bytes = Buffer.from(renderCreatorSound(sound));
    const file = creatorSoundFile(sound);
    assert.equal(file.type, "audio/wav");
    assert.equal(file.name, sound.name + ".wav");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
    assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(bytes.toString("ascii", 8, 12), "WAVE");
    assert.equal(bytes.readUInt16LE(22), 1);
    assert.equal(bytes.readUInt32LE(24), 22050);
    assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
    assert.ok(Math.abs((bytes.length - 44) / 2 / 22050 - sound.seconds) < .001);
    assert.equal(bytes.readInt16LE(44), 0, sound.name);
    assert.equal(bytes.readInt16LE(bytes.length - 2), 0, sound.name);
    let peak = 0;
    for (let offset = 44; offset < bytes.length; offset += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(offset)));
    assert.ok(peak > 1800 && peak < 26000, `${sound.name}: ${peak}`);
    unique.add(bytes.toString("base64"));
  }
  assert.equal(unique.size, sounds.length);
});

test("narração de navegador MP4 é inserida como um arquivo de áudio", async () => {
  const original = Uint8Array.of(1, 2, 3);
  const file = await narrationFile(new Blob([original], { type: "video/mp4" }), 2000);
  assert.equal(file.type, "audio/mp4");
  assert.equal(file.name, "Narração.m4a");
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), original);
});
