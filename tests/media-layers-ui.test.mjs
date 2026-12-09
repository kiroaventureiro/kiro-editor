import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const dir = await mkdtemp(resolve("tests/.media-layers-ui-"));
const out = join(dir, "layers.cjs");
await build({
  entryPoints: ["src/components/MediaLayers.tsx"],
  bundle: true, format: "cjs", platform: "node", jsx: "automatic", outfile: out,
  external: ["react", "react/*"], loader: { ".css": "empty" },
});
const { InsertMediaCard, MediaLayersCard } = (await import(pathToFileURL(out))).default;
const dom = new JSDOM('<!DOCTYPE html><main id="root"></main>');
globalThis.window = dom.window;
globalThis.document = dom.window.document;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.getElementById("root"));
const mount = (component, props) => act(() => root.render(React.createElement(component, props)));
const button = (text) => [...document.querySelectorAll("button")].find(el => el.textContent.trim() === text);
const click = el => act(async () => el.click());
const photo = { id: "p", name: "Foto", kind: "image", start: 2, duration: 3, x: 0, y: 24, scale: .5 };
const movie = { id: "v", name: "Vídeo", kind: "video", start: 2, duration: 3, x: 0, y: 0, scale: .66, chromaKey: "green" };

after(async () => {
  await act(() => root.unmount());
  dom.window.close();
  await rm(dir, { recursive: true, force: true });
});

test("Inserir mídia selects a split section and passes through the imported file", async () => {
  const seen = [];
  await mount(InsertMediaCard, {
    sections: [{ id: "a", start: 0, duration: 2 }, { id: "b", start: 2, duration: 3 }],
    sectionId: "",
    onSelectSection: id => seen.push(id),
    items: [photo],
    onImport: async file => { seen.push(file.name); },
    onRemove: id => seen.push(id),
    canAdd: true,
  });
  const scope = document.querySelector("select");
  assert.deepEqual([...scope.options].map(option => option.value), ["", "a", "b"]);
  await act(async () => {
    scope.value = "b";
    scope.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { configurable: true, value: [new File(["data"], "teste.png", {type:"image/png"})] });
  await act(async () => input.dispatchEvent(new window.Event("change", { bubbles: true })));
  assert.match(document.querySelector('[role="status"]').textContent, /Mídia inserida/);
  await click(button("Remover"));
  assert.deepEqual(seen, ["b", "teste.png", "p"]);
});

test("Camadas exposes position, size, green-screen toggle, view and back-to-front ordering", async () => {
  const seen = [];
  const props = {
    items: [photo, movie], selectedId: "v",
    onSelect: id => seen.push(["select", id]),
    onChange: (id, patch) => seen.push([id, patch]),
    onReorder: (id, direction) => seen.push([id, direction]),
    onReview: id => seen.push(["view", id]),
  };
  await mount(MediaLayersCard, props);
  assert.equal(button("No meio").getAttribute("aria-pressed"), "true");
  assert.equal(button("Grande").getAttribute("aria-pressed"), "true");
  assert.equal(button("Remover fundo verde").getAttribute("aria-pressed"), "true");
  assert.equal(button("Trazer para frente").disabled, true);
  for (const name of ["Em cima", "Pequeno", "Remover fundo verde", "Enviar para trás", "Ver camada no vídeo"])
    await click(button(name));
  await mount(MediaLayersCard, { ...props, selectedId: "p" });
  assert.equal(button("Enviar para trás").disabled, true);
  assert.equal(button("Remover fundo verde").getAttribute("aria-pressed"), "false");
  await click(button("Trazer para frente"));
  await click(button("Remover fundo verde"));
  assert.deepEqual(seen, [
    ["v", {y:-24}], ["v", {scale:.33}], ["v", {chromaKey:undefined}], ["v", -1], ["view", "v"],
    ["p", 1], ["p", {chromaKey:"green"}],
  ]);
});
