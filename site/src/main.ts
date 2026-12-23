import screenshot from "../../docs/images/analysis.png";
import { isGraphAway, PARTS } from "./director.ts";
import { Player } from "./player.ts";
import { createScene, type Scene } from "./scene.ts";
import {
  between,
  clamp,
  GRAPH,
  LENGTH,
  markOf,
  marksOf,
  MISTAKE,
  recentMoves,
  smooth,
  stepAt,
  STEPS,
  track,
  type Mark,
} from "./timeline.ts";

const find = <T extends Element>(selector: string) => {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
};
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

const SYMBOL: Record<Mark, string> = { inaccuracy: "?!", mistake: "?", blunder: "??" };
const FADE = 0.22;

const story = find<HTMLElement>(".story");
const stage = find<HTMLElement>(".stage");
const canvas = find<HTMLCanvasElement>("canvas");
const score = find<HTMLOutputElement>(".board-state output");
const moves = find<HTMLOListElement>(".moves");
const boardState = find<HTMLElement>(".board-state");
const nextButton = find<HTMLButtonElement>(".next");
const backButton = find<HTMLButtonElement>(".back");
const nextName = find<HTMLElement>(".next-name");
const seen = all(".seen");
const still = matchMedia("(prefers-reduced-motion: reduce)");

find<HTMLImageElement>(".app img").src = screenshot;
story.style.setProperty("--length", String(LENGTH));

/** Texts that come and go: visible between data-from and data-to, in screens of scroll. */
const cues = all("[data-from]").map((element) => ({
  element,
  from: Number(element.dataset.from),
  to: element.dataset.to ? Number(element.dataset.to) : 99,
}));

/** Puts every word in its own element, so that an answer can arrive as Claude writes it. */
function splitWords(root: HTMLElement): HTMLElement[] {
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  return texts.flatMap((text) => {
    const words = text.data.split(/(?<=\s)/).map((word) => {
      const span = document.createElement("span");
      span.textContent = word;
      return span;
    });
    text.replaceWith(...words);
    return words.filter((word) => word.textContent!.trim());
  });
}

const messages = all("[data-sent]").map((element) => ({
  element,
  sent: Number(element.dataset.sent),
  told: Number(element.dataset.told),
  words: element.dataset.told ? splitWords(element) : [],
}));

const logs = all(".log");

const inputs = all("[data-type]").map((element) => ({
  element,
  questions: element.dataset.type!.split("|").map((entry) => {
    const [, from, to, text] = /^(\S+) (\S+) (.*)$/.exec(entry)!;
    return { from: Number(from), to: Number(to), text: text! };
  }),
}));

function showTexts(at: number): void {
  for (const { element, from, to } of cues) {
    const shown = Math.min(smooth(between(at, from, from + FADE)), 1 - smooth(between(at, to, to + FADE)));
    element.style.opacity = String(shown);
    element.style.visibility = shown > 0 ? "visible" : "hidden";
  }
  for (const { element, sent, told, words } of messages) {
    element.hidden = at < sent;
    const written = words.length * between(at, sent, told);
    words.forEach((word, i) => (word.style.opacity = i < written ? "1" : "0"));
  }
  for (const log of logs) log.scrollTop = log.scrollHeight;
  for (const { element, questions } of inputs) {
    // The question stays in the box for a moment, then it is sent.
    const typing = questions.find(({ from, to }) => at >= from && at < to + 0.05);
    const text = typing
      ? typing.text.slice(0, Math.ceil(typing.text.length * between(at, typing.from, typing.to)))
      : "";
    if (element.textContent !== text) element.textContent = text;
    element.parentElement!.classList.toggle("typed", text !== "");
  }
  // The app comes to the front: the board stays as a shadow behind it.
  canvas.style.opacity = String(1 - 0.86 * (smooth(between(at, 13.6, 13.95)) * (1 - smooth(between(at, 14.7, 15.1)))));
}

const GRAPH_WIDTH = 330;
const plyX = (ply: number) => (ply / (GRAPH.length - 1)) * 100;
const graphLine = `M0,100 ${GRAPH.map((white, ply) => `L${(plyX(ply) / 100) * GRAPH_WIDTH},${100 - white}`).join(" ")} L${GRAPH_WIDTH},100 Z`;
find(".graph").innerHTML =
  `<clipPath id="played"><rect width="0" height="100"/></clipPath><path clip-path="url(#played)" d="${graphLine}"/>`;
const played = find<SVGRectElement>("#played rect");
const dots = GRAPH.flatMap((white, ply) => {
  const mark = markOf(ply);
  if (!mark) return [];
  const dot = document.createElement("i");
  dot.className = mark;
  dot.style.left = `${plyX(ply)}%`;
  dot.style.top = `${100 - white}%`;
  find(".dots").append(dot);
  return [{ dot, ply }];
});

let shownStep = -1;
let shownPly = 0;

/** The moves and the evaluation change once the piece has landed. */
function showStep(step: number): void {
  const index = Math.floor(step + 0.35);
  if (index === shownStep) return;
  shownStep = index;
  const { eval: text, label, ply } = STEPS[index]!;
  // The graph is of the game: it waits at the mistake while the board shows something else.
  shownPly = ply ?? MISTAKE;
  played.setAttribute("width", String((plyX(shownPly) / 100) * GRAPH_WIDTH));
  for (const { dot, ply: at } of dots) dot.classList.toggle("shown", at <= shownPly);
  score.textContent = text;
  for (const element of seen) element.textContent = label ?? "";
  const items = recentMoves(index).map(({ label, idea, mark }, i, list) => {
    const item = document.createElement("li");
    item.textContent = label;
    if (mark) {
      const symbol = document.createElement("b");
      symbol.className = mark;
      symbol.textContent = SYMBOL[mark];
      item.append(symbol);
    }
    item.classList.toggle("now", i === list.length - 1);
    item.classList.toggle("idea", idea);
    return item;
  });
  moves.replaceChildren(...items);
}

const badges = marksOf(track(STEPS)).map(({ step, square, mark }) => {
  const element = document.createElement("span");
  element.className = mark;
  element.textContent = SYMBOL[mark];
  find(".badges").append(element);
  return { element, step, square };
});

/** The mark of a move stands on its piece for a couple of moves; the mistake's, until it is taken back. */
function showBadges(scene: Scene, step: number): void {
  for (const { element, step: from, square } of badges) {
    const until = from === MISTAKE ? from + 0.1 : from + 2.2;
    const shown = between(step, from - 0.25, from - 0.02) * (1 - between(step, until, until + 0.3));
    element.style.opacity = String(shown);
    if (shown === 0) continue;
    const { x, y } = scene.project(square, 1.3);
    element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${0.5 + 0.5 * smooth(shown)})`;
  }
}

function start(scene: Scene): void {
  const player = new Player();
  let at = -1;
  let last = 0;
  let queued = false;

  const room = () => story.offsetHeight - stage.offsetHeight;
  const scrolled = () => clamp(-story.getBoundingClientRect().top / room()) * LENGTH;
  /** Exact position while a part plays: the page's scroll is rounded to pixels. */
  let lead = 0;

  function frame(now: number): void {
    queued = false;
    const seconds = Math.min(now - last, 50) / 1000;
    last = now;
    if (player.playing) {
      lead = player.advance(lead, seconds, still.matches);
      scrollTo({ top: story.offsetTop + (lead / LENGTH) * room(), behavior: "instant" });
    } else if (Math.abs(scrolled() - lead) > 0.01) lead = scrolled();
    // The board follows the scroll with a little weight, unless the visitor asked for no motion.
    if (at < 0 || still.matches) at = lead;
    else at += (lead - at) * (1 - Math.exp(-seconds * 9));
    if (Math.abs(lead - at) < 0.0008) at = lead;

    const step = stepAt(at);
    scene.render(at, still.matches);
    showTexts(at);
    showStep(step);
    showBadges(scene, step);
    boardState.style.opacity = String(smooth(between(at, 0.8, 1)) * (1 - smooth(between(at, 13.4, 13.6))));
    boardState.classList.toggle("graph-away", isGraphAway(at));
    const next = Player.after(lead);
    nextButton.disabled = next === null;
    backButton.disabled = lead < 0.05;
    nextName.textContent = next?.name ?? PARTS.at(-1)!.name;
    if (at !== lead || player.playing) request();
  }

  function request(): void {
    if (queued) return;
    queued = true;
    requestAnimationFrame((now) => {
      if (now - last > 200) last = now - 16;
      frame(now);
    });
  }

  const go = (direction: "next" | "back") => {
    player[direction](lead);
    request();
  };
  nextButton.addEventListener("click", () => go("next"));
  backButton.addEventListener("click", () => go("back"));
  addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowRight") go("next");
    else if (event.key === "ArrowLeft") go("back");
    else {
      // Any other key may scroll the page, except the ones that press a button.
      if (event.key !== "Enter" && event.key !== " " && event.key !== "Tab") player.stop();
      return;
    }
    event.preventDefault();
  });
  // Scrolling by hand takes over.
  for (const type of ["wheel", "touchmove"]) addEventListener(type, () => player.stop(), { passive: true });

  new ResizeObserver(() => {
    scene.resize(stage.clientWidth, stage.clientHeight);
    request();
  }).observe(stage);
  addEventListener("scroll", request, { passive: true });
  still.addEventListener("change", request);
}

/** Copies the install command. Without permission to copy, selects it instead. */
function setUpCopy(): void {
  const code = document.querySelector<HTMLElement>(".install code")!;
  const button = document.querySelector<HTMLButtonElement>(".copy")!;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 2_000);
    } catch {
      getSelection()?.selectAllChildren(code);
    }
  });
}

setUpCopy();
try {
  start(createScene(canvas));
} catch (error) {
  console.warn("No 3D here, showing the page as text", error);
  document.documentElement.classList.add("plain");
}
