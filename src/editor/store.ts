/**
 * Camada de armazenamento — SEAM para a futura nuvem.
 *
 * Hoje tudo é IndexedDB local (`storage.ts`). Esta interface é o contrato:
 * a UI (App.tsx) passa a depender de `EditorStore`, e não das funções
 * soltas do IndexedDB. Quando a plataforma paga existir, basta criar um
 * `CloudEditorStore` que implemente a mesma interface (com o id do usuário
 * como chave de isolamento) e trocar a fábrica — sem tocar na UI.
 *
 * Isolamento por usuário: `getLocalUserId()` devolve um id estável guardado
 * neste navegador. Hoje ele só identifica o dono local; com login, ele é
 * substituído pelo id da conta.
 */
import type { KiroProject } from "./types";

export interface ProjectStore {
  saveProject(project: KiroProject): Promise<void>;
  loadProject(id: string): Promise<KiroProject | undefined>;
  listProjects(): Promise<KiroProject[]>;
  loadLastProject(): Promise<KiroProject | undefined>;
  /** Prever desde o início: hoje não existe exclusão de projeto nem limpeza de mídias órfãs (ROADMAP item 3). */
  deleteProject(id: string): Promise<void>;
}

export interface MediaStore {
  /** Guarda o arquivo e devolve a URL local para uso imediato. */
  putMedia(id: string, file: Blob): Promise<string>;
  getMedia(id: string): Promise<Blob | undefined>;
  deleteMedia(id: string): Promise<void>;
}

export interface EditorStore extends ProjectStore, MediaStore {}

/** Id estável deste navegador — futuro campo de isolamento por usuário. */
export function getLocalUserId(): string {
  const KEY = "kiro-editor-user-id";
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(KEY, id);
  }
  return id;
}

/**
 * Implementação local do `EditorStore` (Fase 0): IndexedDB + localStorage,
 * as funções que o 0.5 já usa em `storage.ts`. Quando a plataforma paga
 * existir, um `CloudEditorStore` implementa a mesma interface e a fábrica
 * troca — sem tocar na UI.
 */
export class LocalEditorStore implements EditorStore {
  async saveProject(project: KiroProject): Promise<void> {
    const { saveProject } = await import("./storage");
    await saveProject(project);
  }
  async loadProject(id: string): Promise<KiroProject | undefined> {
    const { getProject } = await import("./storage");
    try {
      return await getProject(id);
    } catch {
      return undefined;
    }
  }
  async listProjects(): Promise<KiroProject[]> {
    const { listProjects } = await import("./storage");
    return listProjects();
  }
  async loadLastProject(): Promise<KiroProject | undefined> {
    const { loadLast } = await import("./storage");
    return loadLast();
  }
  async deleteProject(id: string): Promise<void> {
    const { deleteProject } = await import("./storage");
    await deleteProject(id);
  }
  async putMedia(id: string, file: Blob): Promise<string> {
    const { putMedia } = await import("./storage");
    return putMedia(id, file);
  }
  async getMedia(id: string): Promise<Blob | undefined> {
    const { getMediaBlob } = await import("./storage");
    return getMediaBlob(id);
  }
  async deleteMedia(id: string): Promise<void> {
    const { deleteMedia } = await import("./storage");
    await deleteMedia(id);
  }
}

/** Fábrica do armazenamento: hoje sempre local. Com login, escolhe nuvem. */
export function createStore(): EditorStore {
  return new LocalEditorStore();
}
