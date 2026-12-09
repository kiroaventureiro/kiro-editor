import type { KiroProject, MediaAsset } from "./types";
import { isAudioLayer } from "./audioMix";
import { isMediaLayer } from "./mediaLayers";
const LAST = "kiro-editor-last-project";
const urls = new Map<string, string>();
let connection: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  if (!connection) {
    const opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("kiro-editor", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("projects", { keyPath: "id" });
        request.result.createObjectStore("media");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    connection = opened;
    // A conexão pode fechar no meio do uso (a aba hiberna, o navegador
    // fecha o banco): sem este reset, toda transação seguinte falha com
    // "The database connection is closing" e o app avisa que o
    // armazenamento está indisponível.
    void opened.then((database) => {
      database.onclose = () => {
        if (connection === opened) connection = undefined;
      };
      database.onversionchange = () => {
        database.close();
        if (connection === opened) connection = undefined;
      };
    });
  }
  return connection;
}
async function run<T>(
  store: string,
  mode: IDBTransactionMode,
  task: (s: IDBObjectStore) => IDBRequest<T>,
  retried = false,
): Promise<T> {
  const database = await db();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(store, mode);
      const request = task(transaction.objectStore(store));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error ?? request.error);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Gravação interrompida."));
    });
  } catch (e) {
    // A conexão fechou entre o db() e a transação: reabre o banco e
    // tenta mais uma vez (put/get/delete com a mesma chave são
    // idempotentes, então o retry é seguro).
    if (
      !retried &&
      e instanceof DOMException &&
      e.name === "InvalidStateError"
    ) {
      connection = undefined;
      return run(store, mode, task, true);
    }
    throw e;
  }
}
export function cleanProject(p: KiroProject): KiroProject {
  return { ...p, assets: p.assets.map((a) => ({ ...a, path: "" })) };
}
export async function saveProject(p: KiroProject) {
  await run("projects", "readwrite", (s) => s.put(cleanProject(p)));
  localStorage.setItem(LAST, p.id);
}
/** Install all media and their project together; a quota error rolls back the whole copy. */
export async function saveProjectWithMedia(p: KiroProject, blobs: ReadonlyMap<string, Blob>) {
  const database = await db();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(["media", "projects"], "readwrite");
    const media = transaction.objectStore("media");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível guardar a cópia neste navegador."));
    try {
      for (const [id, blob] of blobs) media.add(blob, id);
      transaction.objectStore("projects").add(cleanProject(p));
    } catch (e) {
      transaction.abort();
      reject(e);
    }
  });
}
export async function putMedia(id: string, file: Blob) {
  await run("media", "readwrite", (s) => s.put(file, id));
  if (urls.has(id)) URL.revokeObjectURL(urls.get(id)!);
  const url = URL.createObjectURL(file);
  urls.set(id, url);
  return url;
}
export async function getMediaBlob(id: string): Promise<Blob | undefined> {
  const blob = await run<Blob | undefined>("media", "readonly", (s) =>
    s.get(id),
  );
  return blob;
}
export async function deleteMedia(id: string): Promise<void> {
  await run("media", "readwrite", (s) => s.delete(id));
  if (urls.has(id)) {
    URL.revokeObjectURL(urls.get(id)!);
    urls.delete(id);
  }
}
export async function deleteProject(id: string): Promise<void> {
  const database = await db();
  // A legacy edit copy may share media IDs. Check references and remove the
  // project in one transaction so a saved sibling never loses its original.
  const removed = await new Promise<string[]>((resolve, reject) => {
    const transaction = database.transaction(["projects", "media"], "readwrite");
    const projects = transaction.objectStore("projects");
    const media = transaction.objectStore("media");
    const request = projects.getAll();
    let orphanIds: string[] = [];
    request.onsuccess = () => {
      const saved: KiroProject[] = request.result;
      const referenced = new Set(saved.filter((p) => p.id !== id).flatMap((p) => p.assets.map((a) => a.id)));
      orphanIds = (saved.find((p) => p.id === id)?.assets ?? [])
        .map((a) => a.id).filter((assetId) => !referenced.has(assetId));
      projects.delete(id);
      for (const assetId of orphanIds) media.delete(assetId);
    };
    transaction.oncomplete = () => resolve(orphanIds);
    transaction.onabort = () => reject(transaction.error ?? new Error("Não foi possível excluir o projeto."));
  });
  for (const assetId of removed) {
    const url = urls.get(assetId);
    if (url) URL.revokeObjectURL(url);
    urls.delete(assetId);
  }
  if (localStorage.getItem(LAST) === id) localStorage.removeItem(LAST);
}
export async function hydrate(p: KiroProject): Promise<KiroProject> {
  const assets = await Promise.all(
    p.assets.map(async (a) => {
      if (urls.has(a.id)) return { ...a, path: urls.get(a.id)! };
      const blob = await run<Blob | undefined>("media", "readonly", (s) =>
        s.get(a.id),
      );
      if (!blob) return { ...a, path: "" };
      const url = URL.createObjectURL(blob);
      urls.set(a.id, url);
      return { ...a, path: url };
    }),
  );
  return { ...p, assets };
}
export async function loadLast(): Promise<KiroProject | undefined> {
  const id = localStorage.getItem(LAST);
  if (id) {
    const project = await run<KiroProject | undefined>(
      "projects",
      "readonly",
      (s) => s.get(id),
    );
    if (project) return hydrate(validateProject(project));
  }
  const legacy = localStorage.getItem("kiro-editor-project-v01");
  if (legacy) return hydrate(validateProject(JSON.parse(legacy)));
}
export async function listProjects(): Promise<KiroProject[]> {
  const projects = await run<KiroProject[]>("projects", "readonly", (s) =>
    s.getAll(),
  );
  return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export async function getProject(id: string) {
  const p = await run<KiroProject>("projects", "readonly", (s) => s.get(id));
  return hydrate(validateProject(p));
}
export function validateProject(value: unknown): KiroProject {
  if (!value || typeof value !== "object")
    throw new Error("Arquivo de projeto inválido.");
  const p = value as KiroProject;
  const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  if (
    p.version !== 1 ||
    typeof p.id !== "string" ||
    typeof p.name !== "string" ||
    !p.settings ||
    !["16:9", "9:16", "1:1", "4:5", "2:3", "4:3", "21:9"].includes(
      p.settings.aspectRatio,
    ) ||
    ![p.settings.width, p.settings.height, p.settings.fps].every(
      (n) => finite(n) && n > 0,
    ) ||
    p.settings.width > 7680 ||
    p.settings.height > 7680 ||
    p.settings.fps > 120 ||
    !Array.isArray(p.assets) ||
    !Array.isArray(p.tracks)
  )
    throw new Error("Formato de projeto inválido ou incompatível.");
  const ids = new Set<string>();
  for (const a of p.assets) {
    if (
      !a ||
      typeof a.id !== "string" ||
      ids.has(a.id) ||
      typeof a.name !== "string" ||
      !["video", "audio", "image"].includes(a.type) ||
      (a.duration !== undefined && (!finite(a.duration) || a.duration <= 0))
    )
      throw new Error("Mídia inválida no projeto.");
    ids.add(a.id);
  }
  const clips = new Set<string>(),
    tracks = new Set<string>();
  for (const t of p.tracks) {
    if (
      !t ||
      typeof t.id !== "string" ||
      tracks.has(t.id) ||
      typeof t.name !== "string" ||
      !["video", "audio", "text", "overlay"].includes(t.type) ||
      !Array.isArray(t.clips)
    )
      throw new Error("Trilha inválida.");
    tracks.add(t.id);
    for (const c of t.clips) {
      if (
        !c ||
        typeof c.id !== "string" ||
        clips.has(c.id) ||
        typeof c.name !== "string" ||
        !["video", "audio", "text", "overlay"].includes(c.type) ||
        !finite(c.start) ||
        c.start < 0 ||
        !finite(c.duration) ||
        c.duration <= 0 ||
        (c.assetId !== undefined && !ids.has(c.assetId))
      )
        throw new Error("Clipe inválido.");
      for (const key of [
        "sourceIn",
        "sourceOut",
        "speed",
        "volume",
        "x",
        "y",
        "endX",
        "endY",
        "scale",
        "endScale",
        "rotation",
        "opacity",
        "fadeIn",
        "fadeOut",
        "fontSize",
      ] as const) {
        if (c[key] !== undefined && !finite(c[key]))
          throw new Error("Ajuste de clipe inválido.");
      }
      if (
        (c.speed !== undefined && (c.speed < 0.25 || c.speed > 4)) ||
        (c.sourceIn ?? 0) < 0 ||
        (c.volume ?? 1) < 0 ||
        (c.volume ?? 1) > 1.5
      )
        throw new Error("Ajuste fora dos limites.");
      if (c.chromaKey !== undefined && c.chromaKey !== "green")
        throw new Error("Fundo de clipe inválido.");
      if (c.audioMuted !== undefined && typeof c.audioMuted !== "boolean")
        throw new Error("Ajuste de áudio inválido.");
      for (const key of ["text", "notes", "color"] as const)
        if (c[key] !== undefined && typeof c[key] !== "string")
          throw new Error("Texto inválido.");
      clips.add(c.id);
    }
  }
  if (p.story !== undefined) {
    const s = p.story as unknown as Record<string, unknown>;
    if (
      !s ||
      typeof s !== "object" ||
      s.version !== 1 ||
      !Array.isArray(s.episodes) ||
      !Array.isArray(s.cutLog) ||
      typeof s.activeEpisodeId !== "string"
    )
      throw new Error("História inválida no projeto.");
    const mediaTypes = new Map(p.assets.map(asset => [asset.id, asset.type]));
    for (const episode of p.story.episodes) {
      if (episode?.mediaLayers === undefined) continue;
      const layerIds = new Set<string>();
      if (!Array.isArray(episode.mediaLayers) || episode.mediaLayers.some(layer => {
        if (!isMediaLayer(layer) || mediaTypes.get(layer.assetId) !== layer.kind || layerIds.has(layer.id)) return true;
        layerIds.add(layer.id);
        return false;
      })) throw new Error("Camada inválida no projeto.");
    }
    const audioIds = new Set(p.assets.filter(asset => asset.type === "audio").map(asset => asset.id));
    for (const episode of p.story.episodes) {
      if (episode?.audioLayers === undefined) continue;
      const layerIds = new Set<string>();
      if (!Array.isArray(episode.audioLayers) || episode.audioLayers.some(layer => {
        if (!isAudioLayer(layer) || !audioIds.has(layer.assetId) || layerIds.has(layer.id)) return true;
        layerIds.add(layer.id);
        return false;
      })) throw new Error("Áudio inserido inválido no projeto.");
    }
  }
  return {
    ...p,
    updatedAt:
      typeof p.updatedAt === "string" ? p.updatedAt : new Date().toISOString(),
    assets: p.assets.map((a) => ({
      ...a,
      path: "",
      thumbnail: a.thumbnail?.startsWith("data:image/")
        ? a.thumbnail
        : undefined,
    })),
  };
}
/**
 * HEVC (.mov de iPhone) pode não reproduzir bem neste aparelho: avisa na
 * importação em vez de falhar em silêncio na prévia. `canPlayHevc` é
 * injetável para teste (no navegador, canPlayType de hvc1).
 */
export function hevcWarningFor(
  file: Pick<File, "name" | "type">,
  canPlayHevc?: () => boolean,
): string | null {
  const name = file.name.toLowerCase();
  const likelyHevc =
    name.endsWith(".mov") || file.type === "video/quicktime";
  if (!likelyHevc) return null;
  const plays =
    canPlayHevc !== undefined
      ? canPlayHevc()
      : typeof document !== "undefined" &&
        document
          .createElement("video")
          .canPlayType('video/mp4; codecs="hvc1.1.6.L123.00"') !== "";
  if (plays) return null;
  return "Este arquivo .mov pode usar HEVC e não reproduzir bem neste aparelho — prefira MP4 (H.264).";
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const mediaByExtension: Record<string, MediaAsset["type"]> = {
  mov: "video", mp4: "video", m4v: "video", webm: "video", mkv: "video",
  mp3: "audio", m4a: "audio", wav: "audio", aac: "audio", ogg: "audio", flac: "audio",
  png: "image", jpg: "image", jpeg: "image", webp: "image", gif: "image", avif: "image", heic: "image",
};
export function mediaTypeFor(file: Pick<File, "name" | "type">): MediaAsset["type"] | undefined {
  const mime = file.type.trim().toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("audio/")) return "audio";
  if (mime && mime !== "application/octet-stream" && mime !== "binary/octet-stream") return;
  const extension = file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return extension && Object.hasOwn(mediaByExtension, extension) ? mediaByExtension[extension] : undefined;
}
export async function inspectFile(
  file: File,
): Promise<Omit<MediaAsset, "id" | "path">> {
  const type = mediaTypeFor(file);
  if (!type) throw new Error(`${file.name}: formato não reconhecido.`);
  const url = URL.createObjectURL(file);
  try {
    if (type === "image") {
      const img = new Image();
      img.src = url;
      await img.decode();
      return {
        name: file.name,
        type,
        size: file.size,
        thumbnail: thumbnail(img, img.naturalWidth, img.naturalHeight),
      };
    }
    const el = document.createElement(type);
    el.preload = "auto";
    el.src = url;
    try {
      // A duração e as dimensões chegam com os metadados — bem antes do
      // primeiro quadro decodificado. O código antigo esperava o quadro
      // (`loadeddata`) com limite de 15 s: arquivos grandes de iPhone
      // (.mov/HEVC) demoravam mais que isso para entregar um quadro e a
      // importação morria com "leitura demorou demais".
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${file.name}: leitura demorou demais.`)),
          30000,
        );
        el.onloadedmetadata = () => {
          clearTimeout(timer);
          resolve();
        };
        el.onerror = () => {
          clearTimeout(timer);
          reject(
            new Error(`${file.name}: codec não suportado neste navegador.`),
          );
        };
      });
      if (!Number.isFinite(el.duration) || el.duration <= 0)
        throw new Error(`${file.name}: duração inválida.`);
      const result: Omit<MediaAsset, "id" | "path"> = {
        name: file.name,
        type,
        size: file.size,
        duration: el.duration,
      };
      if (el instanceof HTMLVideoElement) {
        // A miniatura é opcional: tenta buscar um quadro por até 8 s. Se
        // o aparelho não entregar o quadro a tempo, importa sem miniatura
        // (o card mostra o placeholder) em vez de falhar a importação.
        try {
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(
              () => reject(new Error("sem quadro")),
              8000,
            );
            el.onseeked = () => {
              clearTimeout(timer);
              resolve();
            };
            el.onerror = () => {
              clearTimeout(timer);
              reject(new Error("seek"));
            };
            el.currentTime = Math.min(0.1, el.duration / 2);
          });
          result.thumbnail = thumbnail(el, el.videoWidth, el.videoHeight);
        } catch {
          /* Sem miniatura — a importação continua. */
        }
      }
      // Decode bounded audio files only: large media must not freeze import or exhaust memory.
      if (type === "audio" && file.size < 24 * 1024 * 1024) {
        const context = new AudioContext();
        try {
          const audio = await context.decodeAudioData(await file.arrayBuffer());
          const data = audio.getChannelData(0),
            stride = Math.max(1, Math.floor(data.length / 160));
          result.peaks = Array.from({ length: 160 }, (_, i) => {
            let peak = 0;
            for (
              let j = i * stride;
              j < Math.min(data.length, (i + 1) * stride);
              j += 16
            )
              peak = Math.max(peak, Math.abs(data[j]));
            return peak;
          });
        } catch {
          /* Waveform is optional; original audio is still imported. */
        } finally {
          await context.close();
        }
      }
      // HEVC (.mov de iPhone): avisa na importação quando o aparelho não
      // reproduz o codec — em vez de o vídeo importar e depois congelar
      // na prévia sem explicação.
      if (type === "video") {
        const warning = hevcWarningFor(file);
        if (warning) result.warning = warning;
      }
      return result;
    } finally {
      el.removeAttribute("src");
      el.load();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
function thumbnail(source: CanvasImageSource, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 192;
  canvas.height = Math.max(1, Math.round((192 * height) / width));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.7);
}
