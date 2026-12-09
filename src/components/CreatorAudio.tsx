import { useEffect, useRef, useState } from "react";
import { CREATOR_AUDIO_LABEL, CREATOR_SOUND_GROUPS, creatorSoundFile, narrationFile, type CreatorAudioKind } from "../editor/creatorAudio";
import { sectionTime } from "./VideoSections";
import "./CreatorAudio.css";

export interface CreatorAudioItem {
  id: string;
  name: string;
  kind: CreatorAudioKind;
  start: number;
  outside?: boolean;
}

interface Props {
  position: number;
  canAdd?: boolean;
  onReview?: () => void;
  items: CreatorAudioItem[];
  onChoosePosition: () => void;
  onImport: (file: File, kind: CreatorAudioKind) => Promise<void>;
  onRemove: (id: string) => void;
}

const RECORD_LIMIT_MS = 5 * 60 * 1000;

export function CreatorAudio({ position, canAdd = true, items, onChoosePosition, onImport, onRemove, onReview }: Props) {
  const [recordingState, setRecordingState] = useState<"idle" | "opening" | "recording" | "finishing">("idle");
  const [recorded, setRecorded] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const alive = useRef(false);
  const live = useRef<{ stream: MediaStream; recorder: MediaRecorder; limit?: ReturnType<typeof setTimeout> } | undefined>(undefined);
  const audition = useRef<{ player: HTMLAudioElement; url: string } | undefined>(undefined);
  const busyRef = useRef(false);

  function stopListening() {
    const active = audition.current;
    if (!active) return;
    audition.current = undefined;
    active.player.pause();
    active.player.removeAttribute("src");
    active.player.load();
    URL.revokeObjectURL(active.url);
    if (alive.current) setListening("");
  }

  function releaseRecorder() {
    const active = live.current;
    if (!active) return;
    live.current = undefined;
    if (active.limit !== undefined) clearTimeout(active.limit);
    if (active.recorder.state !== "inactive") active.recorder.stop();
    for (const track of active.stream.getTracks()) track.stop();
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopListening();
      releaseRecorder();
    };
  }, []);

  async function add(file: File, kind: CreatorAudioKind) {
    if (!canAdd || busyRef.current) return false;
    busyRef.current = true;
    stopListening();
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await onImport(file, kind);
      if (alive.current) setNotice(`${CREATOR_AUDIO_LABEL[kind]} ${kind === "efeito" ? "inserido" : "inserida"} em ${sectionTime(position)}.`);
      return true;
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Não foi possível inserir o áudio.");
      return false;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function listen(file: File, id: string) {
    const wasPlaying = listening === id;
    stopListening();
    if (wasPlaying) return;
    setError("");
    const url = URL.createObjectURL(file);
    const player = new Audio(url);
    player.volume = .75;
    const current = { player, url };
    audition.current = current;
    setListening(id);
    const done = () => { if (audition.current === current) stopListening(); };
    player.onended = done;
    try {
      await player.play();
    } catch {
      if (audition.current === current) {
        stopListening();
        setError("Não foi possível ouvir este áudio.");
      }
    }
  }

  async function startRecording() {
    if (recordingState !== "idle") return;
    stopListening();
    setNotice("");
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("A gravação não está disponível neste navegador. Você pode importar sua narração.");
      return;
    }
    setRecordingState("opening");
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"]
        .find(mime => MediaRecorder.isTypeSupported(mime));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const active: NonNullable<typeof live.current> = { stream, recorder };
      live.current = active;
      const startedAt = performance.now();
      let stoppedAt = startedAt;
      const finish = () => {
        if (recorder.state === "inactive") return;
        stoppedAt = performance.now();
        setRecordingState("finishing");
        recorder.stop();
      };
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => {
        if (live.current !== active) return;
        releaseRecorder();
        setRecordingState("idle");
        setError("A gravação falhou. Você pode tentar de novo ou importar o áudio.");
      };
      recorder.onstop = async () => {
        if (live.current !== active) return;
        releaseRecorder();
        const recording = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
        try {
          if (!recording.size || (stoppedAt !== startedAt && stoppedAt - startedAt < 120)) {
            throw new Error("A gravação ficou curta demais. Tente gravar novamente.");
          }
          const file = await narrationFile(recording, Math.max(120, (stoppedAt === startedAt ? performance.now() : stoppedAt) - startedAt));
          if (alive.current) setRecorded(file);
        } catch (e) {
          if (alive.current) setError(e instanceof Error ? e.message : "Não foi possível preparar a narração.");
        } finally {
          if (alive.current) setRecordingState("idle");
        }
      };
      recorder.start();
      active.limit = setTimeout(finish, RECORD_LIMIT_MS);
      setRecordingState("recording");
      // Retain the same stop path for a tap and for the safety limit.
      finishRecording.current = finish;
    } catch {
      releaseRecorder();
      stream?.getTracks().forEach(track => track.stop());
      if (alive.current) {
        setRecordingState("idle");
        setError("Não consegui acessar o microfone. Confira a permissão ou importe sua narração.");
      }
    }
  }

  const finishRecording = useRef<() => void>(() => {});
  const blocked = busy || recordingState !== "idle";
  const addBlocked = blocked || !canAdd;
  return <section className="sessions-panel creator-audio" aria-label="Áudio">
    <div className="session-body">
      <h2>Áudio</h2>
      {!canAdd && <p className="panel-tip">Importe um vídeo antes de inserir áudio.</p>}
      {canAdd && <div className="creator-audio-position">
        <p>Inserir em <strong>{sectionTime(position)}</strong></p>
        <button type="button" disabled={blocked} onClick={() => { stopListening(); onChoosePosition(); }}>Escolher ponto no vídeo</button>
      </div>}
      <fieldset>
        <legend>Narração</legend>
        <p className="panel-tip">Grave sua voz ou importe uma gravação.</p>
        <div className="creator-audio-actions">
          {recordingState === "recording" ? <button type="button" onClick={() => finishRecording.current()}>Parar gravação</button>
            : <button type="button" disabled={addBlocked || !!recorded} onClick={() => void startRecording()}>
              {recordingState === "opening" ? "Abrindo microfone…" : recordingState === "finishing" ? "Preparando áudio…" : "Gravar narração"}
            </button>}
          <label className="srt-import" data-disabled={addBlocked}>
            Importar narração
            <input type="file" aria-label="Importar narração" accept="audio/*,.m4a,.webm,.ogg" disabled={addBlocked}
              onChange={e => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (file) void add(file, "narracao");
              }} />
          </label>
        </div>
        {recordingState === "recording" && <p role="status">Gravando sua narração. Até 5 minutos por gravação.</p>}
        {recorded && <div className="creator-audio-actions">
          <button type="button" disabled={busy} onClick={() => void listen(recorded, "narracao")}>
            {listening === "narracao" ? "Parar prévia" : "Ouvir gravação"}
          </button>
          <button type="button" disabled={addBlocked} onClick={() => {
            void add(recorded, "narracao").then(ok => { if (ok && alive.current) setRecorded(undefined); });
          }}>Inserir narração</button>
          <button type="button" disabled={busy} onClick={() => { stopListening(); setRecorded(undefined); }}>Descartar gravação</button>
        </div>}
      </fieldset>
      <fieldset>
        <legend>Música</legend>
        <label className="srt-import" data-disabled={addBlocked}>
          Importar música
          <input type="file" aria-label="Importar música" accept="audio/*,.m4a,.webm,.ogg" disabled={addBlocked}
            onChange={e => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (file) void add(file, "musica");
            }} />
        </label>
      </fieldset>
      <details className="creator-audio-effects">
        <summary>Efeitos sonoros</summary>
        <p className="panel-tip">Ouça antes de inserir. Os sons já vêm no editor.</p>
        {CREATOR_SOUND_GROUPS.map(group => <details key={group.label}>
          <summary>{group.label}</summary>
          <ul>
            {group.sounds.map(sound => <li key={sound.id}>
              <strong>{sound.name}</strong>
              <div className="creator-audio-actions">
                <button type="button" disabled={blocked} aria-label={listening === sound.id ? `Parar ${sound.name}` : `Ouvir ${sound.name}`}
                  onClick={() => void listen(creatorSoundFile(sound), sound.id)}>{listening === sound.id ? "Parar" : "Ouvir"}</button>
                <button type="button" disabled={addBlocked} aria-label={`Inserir ${sound.name}`}
                  onClick={() => void add(creatorSoundFile(sound), "efeito")}>Inserir</button>
              </div>
            </li>)}
          </ul>
        </details>)}
      </details>
      {notice && <p className="panel-tip" role="status">{notice}</p>}
      {error && <p className="panel-tip" role="alert">{error}</p>}
      {items.length > 0 && <section aria-label="Áudios inseridos">
        <h3>Áudios inseridos</h3>
        <ul className="creator-audio-items">
          {items.map(item => <li key={item.id}>
            <span><strong>{item.name}</strong><small>{CREATOR_AUDIO_LABEL[item.kind]} · {sectionTime(item.start)}{item.outside ? " · fora do vídeo" : ""}</small></span>
            <button type="button" disabled={blocked} aria-label={`Remover ${item.name}`} onClick={() => {
              onRemove(item.id);
              setNotice("");
            }}>Remover</button>
          </li>)}
        </ul>
      </section>}
      {onReview && items.some(item => !item.outside) && <button type="button" className="primary" disabled={blocked}
        onClick={() => { stopListening(); onReview(); }}>Ouvir no vídeo</button>}
    </div>
  </section>;
}
