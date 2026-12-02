// 地底人診断：画面の表示と操作（スタート → 質問10問 → 結果 → もう一度）
//
// 結果画面が読むキャラ情報は name・image・profile だけ（internal は表示しない）。
// ホームステイ予想は label・text だけを表示する。

import { PARAMS } from "./params.js";
import { QUESTIONS } from "./questions.js";
import { CHARACTERS } from "./characters.js";
import { HOMESTAY, HOMESTAY_HEADINGS } from "./homestay.js";
import { scoreAnswers, determineType } from "./scoring.js";
import { rankCharacters } from "./compatibility.js";

// 結果画面に出すプロフィール項目（この順番で表示。null や空の項目は出さない）
const PROFILE_FIELDS = [
  { key: "occupation", label: "職業", format: "text" },
  { key: "likes", label: "好きなもの", format: "chips" },
  { key: "personality", label: "性格", format: "list" },
  { key: "background", label: "誕生の背景・ストーリー", format: "list" },
  { key: "foundAt", label: "発見場所", format: "text" },
  { key: "imageColors", label: "イメージカラー", format: "chips" },
  { key: "motifs", label: "モチーフ", format: "chips" },
  { key: "accessories", label: "アクセサリー", format: "chips" },
];

const screens = {
  start: document.getElementById("diagnosis-start"),
  question: document.getElementById("diagnosis-question"),
  result: document.getElementById("diagnosis-result"),
};
const startButton = document.getElementById("diagnosis-start-button");
const chatLog = document.getElementById("diagnosis-chat");
const ZARPY_ICON = "./地底人診断素材/zarpy-icon.png";

let answers = [];
let currentIndex = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function isEmpty(value) {
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0) || value === "";
}

function scrollDiagnosis() {
  const view = document.getElementById("diagnosis-view-content");
  if (view) view.scrollTo({ top: 0 });
  else window.scrollTo({ top: 0 });
}

function showScreen(name) {
  Object.entries(screens).forEach(([key, screen]) => {
    screen.hidden = key !== name;
  });
  if (name !== "question") scrollDiagnosis();
  const heading = screens[name].querySelector("[data-focus]");
  if (heading) heading.focus({ preventScroll: true });
}

// ===== 質問画面（会話） =====
function zarpyIcon() {
  const icon = el("img", "diagnosis-chat-icon");
  icon.src = ZARPY_ICON;
  icon.alt = "";
  return icon;
}

function zarpyTurn(bubbles) {
  const row = el("div", "diagnosis-turn");
  const column = el("div", "diagnosis-bubbles");
  bubbles.forEach((bubble) => column.append(bubble));
  row.append(zarpyIcon(), column);
  return row;
}

function textBubble(text) {
  const bubble = el("p", "diagnosis-bubble", text);
  return bubble;
}

function userBubble(text) {
  const row = el("div", "diagnosis-user");
  row.append(el("p", "diagnosis-user-bubble", text));
  return row;
}

function questionTurn(index, selected) {
  const question = QUESTIONS[index];
  const bubble = el("div", "diagnosis-bubble diagnosis-q-bubble");
  const label = el("p", "diagnosis-q-label");
  const number = el("span", "diagnosis-q-num", `Q.${index + 1}`);
  label.append(number, ` /${QUESTIONS.length}`);
  bubble.append(label, el("p", "diagnosis-q-text", question.text));
  if (selected === undefined) {
    bubble.tabIndex = -1;
    bubble.dataset.focus = "";
  }

  const grid = el("div", "diagnosis-choice-grid");
  question.options.forEach((option, optionIndex) => {
    const button = el("button", "diagnosis-choice", option.label);
    button.type = "button";
    if (selected === optionIndex) button.classList.add("is-selected");
    if (selected !== undefined) button.disabled = true;
    else button.addEventListener("click", () => selectOption(optionIndex));
    grid.append(button);
  });

  const row = el("div", "diagnosis-turn");
  const column = el("div", "diagnosis-bubbles");
  column.append(bubble, grid);
  row.append(zarpyIcon(), column);
  return row;
}

function scrollCurrentQuestion() {
  const screen = screens.question;
  if (!screen) return;
  const target = chatLog.querySelector(".diagnosis-turn.is-current")
    || chatLog.querySelector(".diagnosis-chat-actions");
  if (!target) return;
  const screenRect = screen.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const delta = (targetRect.top + targetRect.height / 2) - (screenRect.top + screenRect.height / 2);
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  screen.scrollTo({ top: screen.scrollTop + delta, behavior });
}

function renderChat() {
  const total = QUESTIONS.length;
  const finished = currentIndex >= total;
  const nodes = [
    zarpyTurn([
      textBubble("キミに相性ぴったりの地底人を\n一緒に見つけよう！"),
      textBubble(`質問は全部で${total}問！\n当てはまる選択肢を選んでね。`),
      textBubble("それじゃあスタート！"),
    ]),
  ];

  const shown = finished ? total : currentIndex + 1;
  for (let index = 0; index < shown; index += 1) {
    if (index > 0) {
      nodes.push(userBubble(QUESTIONS[index - 1].options[answers[index - 1]].label));
      nodes.push(zarpyTurn([
        textBubble("いいね！"),
        textBubble(`じゃあ、${index + 1}問目の質問をするね。`),
      ]));
    }
    const selected = finished || index < currentIndex ? answers[index] : undefined;
    const turn = questionTurn(index, selected);
    if (!finished && index === currentIndex) turn.classList.add("is-current");
    nodes.push(turn);
  }

  if (finished) {
    nodes.push(userBubble(QUESTIONS[total - 1].options[answers[total - 1]].label));
    nodes.push(zarpyTurn([
      textBubble("答えてくれてありがとう！\n質問はこれで終わりだよ。"),
      textBubble("キミに相性ぴったりの地底人がわかったよ！"),
      textBubble("下のボタンを押して結果をチェックしてね！"),
    ]));
    const actions = el("div", "diagnosis-chat-actions");
    const resultButton = el("button", "diagnosis-chat-next", "結果を見る");
    resultButton.type = "button";
    resultButton.append(el("span", "diagnosis-chat-chevron", "›"));
    resultButton.addEventListener("click", showResult);
    const redoButton = el("button", "diagnosis-chat-redo");
    redoButton.type = "button";
    redoButton.append(el("span", "diagnosis-chat-chevron", "‹"), "はじめからやり直す");
    redoButton.addEventListener("click", redoChat);
    actions.append(resultButton, redoButton);
    nodes.push(actions);
  } else {
    nodes.push(el("div", "diagnosis-chat-spacer"));
  }

  chatLog.replaceChildren(...nodes);
  chatLog.querySelectorAll("img").forEach((img) => {
    if (!img.complete) img.addEventListener("load", scrollCurrentQuestion, { once: true });
  });
  requestAnimationFrame(scrollCurrentQuestion);
}

function selectOption(index) {
  answers[currentIndex] = index;
  currentIndex += 1;
  renderChat();
}

function redoChat() {
  answers = [];
  currentIndex = 0;
  renderChat();
}

// ===== 結果 =====
function buildResult() {
  const scores = scoreAnswers(QUESTIONS, answers);
  const type = determineType(scores.ratio);
  const ranking = rankCharacters(QUESTIONS, CHARACTERS, scores);
  return { answers: [...answers], scores, type, ranking, top: ranking[0] };
}

function portrait(character, className) {
  const frame = el("div", className);
  if (character.image) {
    const img = el("img");
    img.src = character.image;
    img.alt = character.name;
    img.loading = "lazy";
    frame.append(img);
  } else {
    frame.classList.add("is-empty");
    frame.append(el("span", "diagnosis-portrait-empty", "イラスト準備中"));
  }
  return frame;
}

function renderHero(top) {
  const card = el("section", `diagnosis-card diagnosis-hero is-${top.id}`);
  const heroPortrait = portrait(top.character, "diagnosis-hero-portrait");
  heroPortrait.querySelector("img")?.removeAttribute("loading");
  const kicker = el("p", "diagnosis-hero-kicker", "あなたと相性ぴったりの地底人は…");
  const name = el("h1", "diagnosis-hero-name", top.character.name);
  name.tabIndex = -1;
  name.dataset.focus = "";
  const percent = el("p", "diagnosis-hero-percent");
  percent.append("相性 ", el("strong", "", `${top.percent}`), "%");
  card.append(heroPortrait, kicker, name, percent);
  return card;
}

function renderAnnounce(result) {
  const card = el("section", "diagnosis-card diagnosis-announce");
  card.append(
    el("h2", "diagnosis-section-title", "結果発表"),
    el("p", "diagnosis-announce-text", `${result.type.phrase}あなたは、${result.top.character.name}と気が合いそう！`),
  );
  return card;
}

function renderType(type) {
  const card = el("section", "diagnosis-card diagnosis-type");
  const traits = el("ul", "diagnosis-chips");
  type.traits.forEach((trait) => traits.append(el("li", "diagnosis-chip", trait)));
  card.append(
    el("h2", "diagnosis-section-title", "あなたの性格タイプ"),
    el("p", "diagnosis-type-name", type.name),
    el("p", "diagnosis-type-catch", type.catch),
    traits,
  );
  return card;
}

function renderParams(stars) {
  const card = el("section", "diagnosis-card diagnosis-params");
  const list = el("ul", "diagnosis-param-list");
  PARAMS.forEach((param) => {
    const value = stars[param.key];
    const row = el("li", "diagnosis-param-row");
    const starText = el("span", "diagnosis-stars");
    starText.setAttribute("aria-label", `★${value}（5段階中）`);
    const filled = el("span", "diagnosis-stars-on", "★".repeat(value));
    const empty = el("span", "diagnosis-stars-off", "★".repeat(5 - value));
    filled.setAttribute("aria-hidden", "true");
    empty.setAttribute("aria-hidden", "true");
    starText.append(filled, empty);
    row.append(el("span", "diagnosis-param-label", param.label), starText);
    list.append(row);
  });
  card.append(el("h2", "diagnosis-section-title", "あなたの性格パラメーター"), list);
  return card;
}

function renderHomestay(characterId) {
  const data = HOMESTAY[characterId];
  if (!data || isEmpty(data.items)) return null;
  const note = el("section", `diagnosis-note diagnosis-homestay is-${data.format}`);
  const list = el("ul", "diagnosis-homestay-list");
  data.items.forEach((item) => {
    const row = el("li", "diagnosis-homestay-item");
    row.append(el("span", "diagnosis-homestay-label", item.label), el("p", "diagnosis-homestay-text", item.text));
    list.append(row);
  });
  note.append(
    el("p", "diagnosis-note-kicker", "ホームステイ予想"),
    el("h2", "diagnosis-note-title", HOMESTAY_HEADINGS[data.format] || ""),
    list,
  );
  return note;
}

function renderProfile(character) {
  const profile = character.profile || {};
  const rows = PROFILE_FIELDS.filter((field) => !isEmpty(profile[field.key]));
  if (rows.length === 0) return null;

  const note = el("section", "diagnosis-note diagnosis-profile");
  const list = el("dl", "diagnosis-profile-list");
  rows.forEach((field) => {
    const value = profile[field.key];
    const dd = el("dd");
    if (field.format === "list") {
      const ul = el("ul", "diagnosis-profile-lines");
      value.forEach((line) => ul.append(el("li", "", line)));
      dd.append(ul);
    } else if (field.format === "chips") {
      const ul = el("ul", "diagnosis-chips is-small");
      (Array.isArray(value) ? value : [value]).forEach((text) => ul.append(el("li", "diagnosis-chip", text)));
      dd.append(ul);
    } else {
      dd.textContent = value;
    }
    const label =
      character.id === "deepy" && field.key === "foundAt" ? "発見日" : field.label;
    list.append(el("dt", "", label), dd);
  });
  note.append(el("p", "diagnosis-note-kicker", "地底調査ノート"), el("h2", "diagnosis-note-title", "プロフィール"), list);
  return note;
}

function renderRanking(ranking) {
  const card = el("section", "diagnosis-card diagnosis-ranking");
  const list = el("ol", "diagnosis-ranking-list");
  ranking.forEach((entry) => {
    const item = el("li", `diagnosis-ranking-item is-${entry.id}`);
    const bar = el("span", "diagnosis-ranking-bar");
    const fill = el("span", "diagnosis-ranking-fill");
    fill.style.width = `${entry.percent}%`;
    bar.append(fill);
    const body = el("span", "diagnosis-ranking-body");
    body.append(el("span", "diagnosis-ranking-name", entry.character.name), bar);
    item.append(
      el("span", "diagnosis-ranking-rank", `${entry.rank}`),
      portrait(entry.character, "diagnosis-ranking-thumb"),
      body,
      el("span", "diagnosis-ranking-percent", `${entry.percent}%`),
    );
    list.append(item);
  });
  card.append(el("h2", "diagnosis-section-title", "7人との相性ランキング"), list);
  return card;
}

function renderActions() {
  const actions = el("div", "diagnosis-actions");
  const retry = el("button", "diagnosis-button is-primary", "もう一度診断する");
  retry.type = "button";
  retry.addEventListener("click", restart);
  actions.append(retry);
  return actions;
}

function showResult() {
  const result = buildResult();
  const container = screens.result;
  container.replaceChildren(
    ...[
      renderHero(result.top),
      renderAnnounce(result),
      renderType(result.type),
      renderParams(result.scores.stars),
      renderHomestay(result.top.id),
      renderProfile(result.top.character),
      renderRanking(result.ranking),
      renderActions(),
    ].filter(Boolean),
  );
  showScreen("result");
  container.dispatchEvent(new Event("deepys:diagnosis-completed", { bubbles: true }));
}

function start() {
  answers = [];
  currentIndex = 0;
  showScreen("question");
  renderChat();
}

function restart() {
  screens.result.replaceChildren();
  answers = [];
  currentIndex = 0;
  showScreen("start");
}

startButton.addEventListener("click", start);
