// Real browser compositor regression: native stack, inspect green-key alpha,
// then decode a browser export to verify placement, stacking and audio.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const dir = await mkdtemp(join(tmpdir(), "kiro-media-overlays-"));
const fixture = (name, background, size, d, frequency, box) => {
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=c=${background}:s=${size}:r=30:d=${d}`, "-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=${d}`,
    ...(box ? ["-vf", box] : []), "-c:v", "libvpx-vp9", "-c:a", "libopus", "-shortest", join(dir, name)]);
};
fixture("main.webm", "red", "160x160", 4, 440);
fixture("layer.webm", "0x00cc00", "100x100", 2.2, 1200, "drawbox=30:30:40:40:magenta:t=fill");
const port = 4178;
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", String(port), "--strictPort"]);
let browser;
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  browser = await chromium.launch({
    headless: true, ...(process.env.KIRO_BROWSER_PATH ? { executablePath: process.env.KIRO_BROWSER_PATH } : {}),
  });
  const page = await browser.newPage({ acceptDownloads: true });
  await page.goto(base);
  // Deliver the fixtures in the browser without adding e2e assets to the repo.
  await page.route("**/overlay-fixtures/*", async route => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1);
    assert.ok(["main.webm", "layer.webm"].includes(name));
    await route.fulfill({ path: join(dir, name), contentType: "video/webm" });
  });
  await page.evaluate(async () => {
    const [{ default: React }, { default: ReactDOM }, { default: Preview }, { putMedia }, { renderVideo }] = await Promise.all([
      import("/node_modules/.vite/deps/react.js"),
      import("/node_modules/.vite/deps/react-dom_client.js"),
      import("/src/components/Preview.tsx"),
      import("/src/editor/storage.ts"),
      import("/src/editor/engine.ts"),
    ]);
    const main = await (await fetch("/overlay-fixtures/main.webm")).blob();
    const overlay = await (await fetch("/overlay-fixtures/layer.webm")).blob();
    const png = document.createElement("canvas");
    png.width = png.height = 100;
    const ctx = png.getContext("2d");
    ctx.fillStyle = "#00dd00";
    ctx.fillRect(0, 0, 100, 100);
    ctx.clearRect(40, 40, 20, 20);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(30, 30, 40, 10);
    await Promise.all([putMedia("m", main), putMedia("v", overlay), putMedia("i", await new Promise(r => png.toBlob(r)))]);
    const settings = { width: 400, height: 400, fps: 30, aspectRatio: "1:1" };
    const baseClip = { name: "file", sourceIn: 0 };
    const project = { settings, assets: [
      { id: "m", name: "main", type: "video" },
      { id: "v", name: "video layer", type: "video" },
      { id: "i", name: "photo layer", type: "image" },
    ], tracks: [
      { id: "video", type: "video", clips: [{ ...baseClip, id: "main", assetId: "m", type: "video", start: 0, duration: 4 }] },
      { id: "text", type: "text", clips: [{ id: "caption", name: "Above", text: "Above", type: "text", start: 0, duration: 4, y: 40 }] },
      { id: "overlay", type: "overlay", clips: [
        { ...baseClip, id: "video-layer", assetId: "v", type: "overlay", start: 1, duration: 2, x: 20, scale: .5, chromaKey: "green" },
        { ...baseClip, id: "photo-layer", assetId: "i", type: "overlay", start: .5, duration: 2, x: 20, scale: .4, chromaKey: "green" },
      ] },
    ] };
    const node = document.createElement("div");
    Object.assign(node.style, { height: "600px", width: "650px", position: "fixed", top: "10px", left: "10px", background: "#111", zIndex: 10001 });
    document.body.append(node);
    function Fixture() {
      const [time, setTime] = React.useState(1.5);
      const [playing, setPlaying] = React.useState(false);
      const [visibleProject, setVisibleProject] = React.useState(project);
      window.repositionOverlayTime = setTime;
      window.changeOverlayStack = () => setVisibleProject({
        ...project,
        tracks: project.tracks.map(track => track.type !== "overlay" ? track : {
          ...track,
          clips: [...track.clips].reverse().map(clip => ({ ...clip, chromaKey: undefined })),
        }),
      });
      return React.createElement(Preview, { project: visibleProject, time, playing, onTime: setTime, onPlaying: setPlaying,
        minimal: true, safeZone: false, fill: "conter", canFill: false });
    }
    ReactDOM.createRoot(node).render(React.createElement(Fixture));
    window.exportLayerFixture = async () => {
      const { blob, extension } = await renderVideo(project, 400, new AbortController().signal, () => {});
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "overlay." + extension;
      a.click();
    };
  });
  const main = page.getByTestId("preview-video").locator("video");
  const layers = page.getByTestId("preview-media-layers");
  const photo = layers.locator('[data-overlay-id="photo-layer"]');
  const video = layers.locator('[data-overlay-id="video-layer"]');
  await main.waitFor();
  await photo.locator("canvas").waitFor();
  await video.locator("canvas").waitFor();
  assert.deepEqual(await layers.locator(":scope > div").evaluateAll(nodes => nodes.map(n => n.dataset.overlayId)), ["video-layer", "photo-layer"]);
  assert.equal(await photo.evaluate(el => el.style.left), "70%");
  assert.equal(await video.locator("video").evaluate(v => v.muted), true);
  assert.deepEqual(await photo.locator("canvas").evaluate(c => {
    const ctx = c.getContext("2d");
    return [
      ctx.getImageData(5, 5, 1, 1).data[3],                 // transparent keyed green
      Array.from(ctx.getImageData(31, 33, 1, 1).data),   // opaque blue
      ctx.getImageData(50, 50, 1, 1).data[3],             // existing PNG alpha
    ];
  }), [0, [0, 0, 255, 255], 0]);
  const getVideoTime = () => video.locator("video").evaluate(v => v.currentTime);
  const before = await getVideoTime();
  await page.getByRole("button", { name: "Reproduzir montagem" }).click();
  await page.waitForFunction(t => document.querySelector('[data-overlay-id="video-layer"] video')?.currentTime > t + .18, before);
  await page.getByRole("button", { name: "Pausar", exact: true }).click();
  await page.evaluate(() => window.changeOverlayStack());
  await video.locator("canvas").waitFor({ state: "detached" });
  await photo.locator("canvas").waitFor({ state: "detached" });
  assert.deepEqual(await layers.locator(":scope > div").evaluateAll(nodes => nodes.map(n => n.dataset.overlayId)), ["photo-layer", "video-layer"]);
  assert.equal(await video.locator("video").evaluate(el => getComputedStyle(el).opacity), "1");
  await page.evaluate(() => window.repositionOverlayTime(.2));
  await video.waitFor({ state: "detached" });
  await photo.waitFor({ state: "detached" });
  await main.waitFor();

  const pendingDownload = page.waitForEvent("download");
  await page.evaluate(() => window.exportLayerFixture());
  const downloaded = await pendingDownload;
  const path = join(dir, downloaded.suggestedFilename());
  await downloaded.saveAs(path);
  const pixel = (time, x, y) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(time), "-i", path,
    "-frames:v", "1", "-vf", `crop=2:2:${x}:${y},scale=1:1`, "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"])];
  const red = (rgb) => rgb[0] > 200 && rgb[1] < 40 && rgb[2] < 40;
  assert.ok(red(pixel(1.7, 195, 110)), "green layer background must reveal the base");
  assert.ok(red(pixel(.25, 280, 200)), "before the insert, the original fills the frame");
  const magenta = pixel(1.7, 280, 200);
  assert.ok(magenta[0] > 175 && magenta[2] > 175 && magenta[1] < 70, `video subject: ${magenta}`);
  const blue = pixel(1.7, 260, 176);
  assert.ok(blue[2] > 175 && blue[0] < 90 && blue[1] < 90, `photo subject above the video overlay: ${blue}`);
  const pcm = execFileSync("ffmpeg", ["-v", "error", "-ss", "1.5", "-t", "0.5", "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1"]);
  const amplitude = hz => {
    let re = 0, im = 0;
    for (let i = 0; i * 4 < pcm.length; i++) {
      const v = pcm.readFloatLE(i * 4);
      re += v * Math.cos(i * 2 * Math.PI * hz / 8000);
      im += v * Math.sin(i * 2 * Math.PI * hz / 8000);
    }
    return Math.hypot(re, im) * 8 / pcm.length;
  };
  assert.ok(amplitude(440) > .06 && amplitude(1200) < .006, "base audio remains audible, video overlay sound is excluded");
  console.log("Real preview and decoded export: keyed still + keyed video, stacking, position, transparency, and silent video overlay passed.");
} finally {
  await browser?.close();
  server.kill();
  await rm(dir, { recursive: true, force: true });
}
