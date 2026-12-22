import game from "./game.json";
import { createScene, type Scene } from "./scene.ts";
import { between, clamp, LENGTH, MISTAKE, recentMoves, smooth, stepAt, STEPS } from "./timeline.ts";

const find = <T extends Element>(selector: string) => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
};

const story = find<HTMLElement>(".story");
const stage = find<HTMLElement>(".stage");
const badge = find<HTMLElement>(".badge");
const share = find<HTMLElement>(".share");
const score = find<HTMLOutputElement>(".board-state output");
const moves = find<HTMLOListElement>(".moves");
const boardState = find<HTMLElement>(".board-state");
const still = matchMedia("(prefers-reduced-motion: reduce)");

story.style.setProperty("--length", String(LENGTH));
find('[data-eval="instead"]').textContent = game.instead[0]!.eval;
find('[data-eval="mistake"]').textContent = game.moves[MISTAKE - 1]!.eval;

/** Texts that come and go: visible between data-from and data-to, in screens of scroll. */
const cues = [...document.querySelectorAll<HTMLElement>("[data-from]")].map((element) => ({
  element,
  from: Number(element.dataset.from),
  to: element.dataset.to ? Number(element.dataset.to) : 99,
}));

const typed = find<HTMLElement>("[data-type-from]");
const question = typed.textContent;

const FADE = 0.22;
const B5 = 25;

function showTexts(at: number): void {
  for (const { element, from, to } of cues) {
    const shown = Math.min(smooth(between(at, from, from + FADE)), 1 - smooth(between(at, to, to + FADE)));
    element.style.opacity = String(shown);
    element.style.visibility = shown > 0 ? "visible" : "hidden";
  }
  const length = Math.round(
    question.length * between(at, Number(typed.dataset.typeFrom), Number(typed.dataset.typeTo)),
  );
  typed.textContent = question.slice(0, length);
  // Keeps the bubble at its full width while the question is typed.
  typed.dataset.rest = question.slice(length);
}

let shownStep = -1;

/** The moves and the evaluation change once the piece has landed. */
function showStep(step: number): void {
  const index = Math.floor(step + 0.35);
  if (index === shownStep) return;
  shownStep = index;
  const { white, eval: text } = STEPS[index]!;
  share.style.width = `${white}%`;
  score.textContent = text;
  const items = recentMoves(index).map(({ label, idea }, i, all) => {
    const item = document.createElement("li");
    item.textContent = label;
    item.classList.toggle("now", i === all.length - 1);
    item.classList.toggle("idea", idea);
    return item;
  });
  moves.replaceChildren(...items);
}

function showBadge(scene: Scene, at: number): void {
  const shown = between(at, 3.8, 3.95) * (1 - between(at, 6.25, 6.35));
  badge.style.opacity = String(shown);
  if (shown === 0) return;
  const { x, y } = scene.project(B5, 1.25);
  badge.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${0.6 + 0.4 * smooth(shown)})`;
}

function start(scene: Scene): void {
  let at = -1;
  let last = 0;
  let queued = false;

  const goal = () => {
    const room = story.offsetHeight - stage.offsetHeight;
    return clamp(-story.getBoundingClientRect().top / room) * LENGTH;
  };

  function frame(now: number): void {
    queued = false;
    const wanted = goal();
    // The board follows the scroll with a little weight, unless the visitor asked for no motion.
    const pull = at < 0 || still.matches ? 1 : 1 - Math.exp((-Math.min(now - last, 50) / 1000) * 9);
    last = now;
    at += (wanted - Math.max(at, 0)) * pull + (at < 0 ? -at : 0);
    if (Math.abs(wanted - at) < 0.0008) at = wanted;
    scene.render(at, still.matches);
    showTexts(at);
    showStep(stepAt(at));
    showBadge(scene, at);
    const playing = smooth(between(at, 0.7, 0.9)) * (1 - smooth(between(at, 10.9, 11.1)));
    boardState.style.opacity = String(playing);
    if (at !== wanted) request();
  }

  function request(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame((now) => {
      if (now - last > 200) last = now - 16;
      frame(now);
    });
  }

  new ResizeObserver(() => {
    scene.resize(stage.clientWidth, stage.clientHeight);
    request();
  }).observe(stage);
  addEventListener("scroll", request, { passive: true });
  still.addEventListener("change", request);
}

try {
  start(createScene(find<HTMLCanvasElement>("canvas")));
} catch (error) {
  console.warn("No 3D here, showing the page as text", error);
  document.documentElement.classList.add("plain");
}
