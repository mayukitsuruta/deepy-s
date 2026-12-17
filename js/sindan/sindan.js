// 地底人診断：画面の表示と操作（スタート → 質問10問 → 結果 → もう一度）
//
// 結果画面が読むキャラ情報は name・image だけ（profile・internal は表示しない）。
// ホームステイ予想は label・text だけを表示する。

import { PARAMS } from "./params.js";
import { QUESTIONS } from "./questions.js";
import { CHARACTERS } from "./characters.js";
import { HOMESTAY, HOMESTAY_HEADINGS } from "./homestay.js";
import { scoreAnswers, determineType } from "./scoring.js";
import { rankCharacters } from "./compatibility.js";

const screens = {
  start: document.getElementById("diagnosis-start"),
  question: document.getElementById("diagnosis-question"),
  result: document.getElementById("diagnosis-result"),
};
const startButton = document.getElementById("diagnosis-start-button");
const backButton = document.getElementById("diagnosis-back");
const redoButton = document.getElementById("diagnosis-redo");
const chatLog = document.getElementById("diagnosis-chat");
const chatScroll = chatLog.parentElement;
const ZARPY_ICON = "./地底人診断素材/zarpy-icon.svg";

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
  if (!chatScroll) return;
  const target = chatLog.querySelector(".diagnosis-turn.is-current")
    || chatLog.querySelector(".diagnosis-chat-actions");
  if (!target) return;
  const screenRect = chatScroll.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const margin = 12;
  const centered = (targetRect.top + targetRect.height / 2) - (screenRect.top + screenRect.height / 2);
  const showBottom = targetRect.bottom - (screenRect.bottom - margin);
  const delta = Math.max(centered, showBottom);
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  chatScroll.scrollTo({ top: chatScroll.scrollTop + delta, behavior });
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
    actions.append(resultButton);
    nodes.push(actions);
  } else {
    nodes.push(el("div", "diagnosis-chat-spacer"));
  }

  if (backButton) backButton.hidden = currentIndex <= 0;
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

function goBack() {
  if (currentIndex <= 0) return;
  currentIndex -= 1;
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

// ===== 結果：1枚目の紙（診断結果・あなたの性格タイプ） =====
function renderSummary(result) {
  const { top, type } = result;
  const paper = el("section", `diagnosis-paper diagnosis-summary is-${top.id}`);
  const name = el("h1", "diagnosis-summary-name", top.character.name);
  name.tabIndex = -1;
  name.dataset.focus = "";

  const percent = el("p", "diagnosis-summary-percent");
  percent.append(el("span", "diagnosis-summary-percent-label", "相性"), el("strong", "", `${top.percent}`), el("span", "diagnosis-summary-percent-unit", "%"));

  const description = el("p", "diagnosis-summary-description");
  description.append(
    type.catch,
    el("br"),
    `${type.phrase}あなたは、${top.character.name}と気が合いそう！`,
  );

  const traits = el("ul", "diagnosis-summary-tags");
  type.traits.forEach((trait) => traits.append(el("li", "diagnosis-summary-tag", `#${trait}`)));

  const text = el("div", "diagnosis-summary-text");
  text.append(name, percent, el("p", "diagnosis-summary-type", type.name), description, traits);

  const figure = portrait(top.character, "diagnosis-summary-portrait");
  const figureImg = figure.querySelector("img");
  if (figureImg) {
    figureImg.removeAttribute("loading");
    // 登場アニメーションが始まるまでは隠しておく（playCharacterAppear で表示する）
    figureImg.classList.add("is-before-appear");
  }

  const body = el("div", "diagnosis-summary-body");
  body.append(text, figure);
  paper.append(el("p", "diagnosis-summary-kicker", "あなたと相性ぴったりの地底人は…"), body);
  return paper;
}

// 吹き出し画像（sindan-comment.png）の上に見出しを置く
function bubbleTitle(text) {
  return el("h2", "diagnosis-bubble-title", text);
}

function renderParams(stars) {
  const block = el("section", "diagnosis-block diagnosis-params");
  const list = el("ul", "diagnosis-param-list");
  // いちばん高い星の数（丸で囲む項目を決める）
  const topValue = Math.max(...PARAMS.map((param) => stars[param.key]));
  PARAMS.forEach((param) => {
    const value = stars[param.key];
    const row = el("li", value === topValue ? "diagnosis-param-row is-top" : "diagnosis-param-row");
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
  block.append(bubbleTitle("あなたの性格パラメーター"), list);
  return block;
}

function renderHomestay(characterId) {
  const data = HOMESTAY[characterId];
  if (!data || isEmpty(data.items)) return null;
  const block = el("section", `diagnosis-block diagnosis-homestay is-${data.format}`);
  const list = el("ul", "diagnosis-homestay-list");
  data.items.forEach((item) => {
    const row = el("li", "diagnosis-homestay-item");
    row.append(el("span", "diagnosis-homestay-label", item.label), el("p", "diagnosis-homestay-text", item.text));
    list.append(row);
  });
  block.append(bubbleTitle(HOMESTAY_HEADINGS[data.format] || ""), list);
  return block;
}

// ===== 結果：2枚目の紙（性格パラメーター・ホームステイ予報） =====
function renderDetails(result) {
  const paper = el("section", "diagnosis-paper diagnosis-details");
  paper.append(...[renderParams(result.scores.stars), renderHomestay(result.top.id)].filter(Boolean));
  return paper;
}

// ===== 結果：ZARPYの案内（ZARPY自身は案内役。名前とボタンの色は1位の地底人で切り替え） =====
function renderGuide(top) {
  const guide = el("section", `diagnosis-guide is-${top.id}`);
  const zarpy = el("img", "diagnosis-guide-zarpy");
  zarpy.src = "./地底人診断素材/sindan-zarpy.webp";
  zarpy.alt = "";
  const bubble = el("p", "diagnosis-guide-bubble");
  bubble.append("診断お疲れ様っ！", el("br"), `${top.character.name}のところまで案内するね！`);
  const button = el("button", "diagnosis-guide-button");
  button.type = "button";
  button.append("この子に", el("br"), "会いにいく！");
  button.addEventListener("click", () => {
    button.dispatchEvent(new CustomEvent("deepys:diagnosis-visit", {
      bubbles: true,
      detail: { characterId: top.id },
    }));
  });
  guide.append(zarpy, bubble, button);
  return guide;
}

function renderActions() {
  const actions = el("div", "diagnosis-actions");
  const retry = el("button", "diagnosis-chat-redo diagnosis-result-restart");
  retry.type = "button";
  retry.append(el("span", "diagnosis-chat-chevron", "‹"), "はじめからやり直す");
  retry.addEventListener("click", restart);
  actions.append(retry);
  return actions;
}

// キャラの登場アニメーション（下から「ぴょこっ」）を始める。
// 診断が終わるとアイテム獲得のポップアップ（main.js の #story-item-reward）が出るので、
// 出ている間は待って、閉じてから動かす。画像の読み込みが終わるのも待つ。
function playCharacterAppear(container) {
  const img = container.querySelector(".diagnosis-summary-portrait img");
  if (!img) return;
  const appear = () => {
    img.classList.remove("is-before-appear");
    img.classList.add("is-appear");
  };
  const appearWhenLoaded = () => {
    if (img.complete) appear();
    else img.addEventListener("load", appear, { once: true });
  };
  const popup = document.getElementById("story-item-reward");
  if (!popup || popup.hidden) {
    appearWhenLoaded();
    return;
  }
  const observer = new MutationObserver(() => {
    if (!popup.hidden) return;
    observer.disconnect();
    appearWhenLoaded();
  });
  observer.observe(popup, { attributes: true, attributeFilter: ["hidden"] });
}

function showResult() {
  const result = buildResult();
  const container = screens.result;
  container.replaceChildren(
    renderSummary(result),
    renderDetails(result),
    renderGuide(result.top),
    renderActions(),
  );
  showScreen("result");
  container.dispatchEvent(new Event("deepys:diagnosis-completed", { bubbles: true }));
  playCharacterAppear(container);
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
backButton?.addEventListener("click", goBack);
redoButton.addEventListener("click", restart);
