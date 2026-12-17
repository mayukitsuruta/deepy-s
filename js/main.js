import { db, auth } from "./firebase.js";
import {
  avatarPresetKey,
  createSpaceView,
  getActivityRewardItem,
  normalizeSpaceHouses,
  renderAvatar,
  FRIENDSHIP_BADGE,
  clampFriendshipPoints,
  friendshipChange,
  friendshipPoints,
  STORY_CLEAR_FIELDS,
  STORY_CLEAR_REWARDS,
  STORY_FRIENDSHIP_REWARD,
} from "./space.js";
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  signInWithPopup,
  signInWithCredential,
  onAuthStateChanged,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-auth.js";
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js";

document.addEventListener(
  "pointerdown",
  (event) => {
    document.documentElement.classList.toggle(
      "touch-input",
      event.pointerType === "touch" || event.pointerType === "pen",
    );
  },
  true,
);
document.addEventListener(
  "keydown",
  () => {
    document.documentElement.classList.remove("touch-input");
  },
  true,
);

function initCharacterCarousel(carousel) {
  const cards = Array.from(carousel.querySelectorAll(".character-card"));
  const status = carousel.querySelector(".carousel-status");
  const ring = carousel.querySelector(".carousel-ring");
  // Repeat the four characters around the drum so the neighbours are visible from the front.
  const step = 180 / cards.length;
  let position = 0;
  let drag = null;
  let suppressClick = false;

  cards.forEach((card, index) => {
    card.style.setProperty("--slot-angle", `${index * step}deg`);
    for (const offset of [0, 180]) {
      const back = document.createElement("div");
      back.classList.add(
        "carousel-back",
        card.querySelector(".character-button").dataset.character,
      );
      back.setAttribute("aria-hidden", "true");
      back.dataset.index = index;
      back.style.setProperty("--slot-angle", `${index * step + offset}deg`);
      ring.append(back);
    }
  });

  function rotateTo(next) {
    // Keep whole turns so the last-to-first animation continues in the same direction.
    position = next;
    const index = ((next % cards.length) + cards.length) % cards.length;
    const active = cards[index];
    carousel.style.setProperty("--carousel-rotation", `${next * step}deg`);
    active.removeAttribute("aria-hidden");
    active.setAttribute("aria-current", "true");
    if (
      carousel.querySelector(".character-card:focus-within") &&
      !active.matches(":focus-within")
    ) {
      active.querySelector(".character-button").focus({ preventScroll: true });
    }
    cards.forEach((card) => {
      if (card === active) return;
      card.setAttribute("aria-hidden", "true");
      card.removeAttribute("aria-current");
    });
    status.textContent = `${active.querySelector("h3").textContent}（${index + 1} / ${cards.length}）`;
  }

  rotateTo(0);
  carousel
    .querySelector(".carousel-prev")
    .addEventListener("click", () => rotateTo(position - 1));
  carousel
    .querySelector(".carousel-next")
    .addEventListener("click", () => rotateTo(position + 1));
  carousel.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    rotateTo(position + (event.key === "ArrowRight" ? 1 : -1));
  });

  carousel.addEventListener(
    "click",
    (event) => {
      if (suppressClick && event.detail > 0) {
        event.stopPropagation();
        event.preventDefault();
        return;
      }
      const back = event.target.closest(".carousel-back");
      const card = back
        ? cards[Number(back.dataset.index)]
        : event.target.closest(".character-card");
      if (!card) return;
      if (card.hasAttribute("aria-current")) {
        if (!back && !event.target.closest(".character-button"))
          card.querySelector(".character-button").click();
        return;
      }
      let distance = (cards.indexOf(card) - position) % cards.length;
      if (Math.abs(distance) > cards.length / 2)
        distance -= Math.sign(distance) * cards.length;
      rotateTo(position + distance);
    },
    true,
  );

  carousel.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    if (event.target.closest(".carousel-arrow")) return;
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      distance: Math.min(carousel.clientWidth * 0.5, 280),
    };
  });

  carousel.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (drag.start === undefined) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(event.clientY - drag.y))
        return;
      drag.start =
        parseFloat(
          getComputedStyle(carousel).getPropertyValue("--carousel-rotation"),
        ) / step;
      carousel.setPointerCapture(event.pointerId);
      carousel.classList.add("is-dragging");
    }
    carousel.style.setProperty(
      "--carousel-rotation",
      `${(drag.start - dx / drag.distance) * step}deg`,
    );
  });

  function finishDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.start !== undefined) {
      carousel.classList.remove("is-dragging");
      suppressClick = true;
      const travel = (drag.x - event.clientX) / drag.distance;
      const flick = Math.abs(travel) >= 0.22 && Math.abs(travel) < 0.5;
      const next = flick
        ? Math.round(drag.start) + Math.sign(travel)
        : Math.round(drag.start + travel);
      rotateTo(event.type === "pointerup" ? next : position);
    }
    drag = null;
  }
  carousel.addEventListener("pointerup", finishDrag);
  carousel.addEventListener("pointercancel", finishDrag);
  carousel.addEventListener("lostpointercapture", (event) => {
    if (event.target === carousel) finishDrag(event);
  });
  carousel.addEventListener("pointerleave", (event) => {
    if (
      drag?.id === event.pointerId &&
      !carousel.hasPointerCapture(event.pointerId)
    )
      drag = null;
  });
}

console.log("DEEPY’sのFirebase接続準備ができました！");
console.log("Firestore:", db);

// 画面を取得
const firstView = document.getElementById("first-view");
const landingScreen = document.getElementById("landing-screen");
const loginScreen = document.getElementById("login-screen");

// ゲスト参加画面
const guestScreen = document.getElementById("guest-screen");
const guestButton = document.getElementById("guest-button");
const backButton = document.getElementById("back-to-login");

const guestForm = document.getElementById("guest-form");
const guestName = document.getElementById("guest-name");

const homeScreen = document.getElementById("home-screen");
const homeNickname = document.getElementById("home-nickname");
const descentScreen = document.getElementById("descent-screen");
const descentMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let descentActive = false;
let descentGeneration = 0;
let descentStartedAt = 0;

function descentTimings() {
  const reduce = descentMotion.matches;
  return { hold: reduce ? 700 : 5000, leave: reduce ? 180 : 650 };
}

function setScreensInert(inert) {
  document.querySelectorAll("body > .screen").forEach((element) => {
    element.toggleAttribute("inert", inert);
  });
}

function restartDescentWorld() {
  const world = descentScreen.querySelector(".descent-world");
  if (!world) return;
  world.style.animation = "none";
  void world.offsetWidth;
  world.style.animation = "";
}

function beginDescent(fresh = false) {
  if (!descentActive || fresh) {
    descentGeneration += 1;
    descentActive = true;
    descentStartedAt = fresh
      ? Date.now()
      : descentStartedAt || window.__deepysDescentStart || Date.now();
    if (fresh) descentScreen.classList.remove("is-leaving");
  }
  document.documentElement.classList.add("is-descending");
  if (fresh) restartDescentWorld();
  descentScreen.setAttribute("aria-busy", "true");
  setScreensInert(true);
  return descentGeneration;
}

function waitForDescent() {
  const elapsed = descentStartedAt ? Date.now() - descentStartedAt : 0;
  const remain = Math.max(0, descentTimings().hold - elapsed);
  return new Promise((resolve) => {
    window.setTimeout(resolve, remain);
  });
}

function finishDescent() {
  if (!descentActive) return Promise.resolve();
  const token = descentGeneration;
  descentScreen.classList.add("is-leaving");
  setScreensInert(false);
  return new Promise((resolve) => {
    window.setTimeout(() => {
      if (token !== descentGeneration) {
        resolve();
        return;
      }
      descentScreen.classList.remove("is-leaving");
      document.documentElement.classList.remove("is-descending");
      descentScreen.setAttribute("aria-busy", "false");
      descentActive = false;
      descentStartedAt = 0;
      if (!homeScreen.hidden) settlePhoneViewport();
      resolve();
    }, descentTimings().leave);
  });
}

function cancelDescent() {
  if (
    !descentActive &&
    !document.documentElement.classList.contains("is-descending")
  )
    return;
  descentGeneration += 1;
  descentActive = false;
  descentStartedAt = 0;
  descentScreen.classList.remove("is-leaving");
  document.documentElement.classList.remove("is-descending");
  descentScreen.setAttribute("aria-busy", "false");
  setScreensInert(false);
}

function returnToTop() {
  cancelDescent();
  showScreen(firstView);
}

if (document.documentElement.classList.contains("is-descending")) {
  beginDescent();
}

const logoutButton = document.getElementById("logout-button");

const openRegister = document.getElementById("open-register");
const deleteAccountButton = document.getElementById("delete-account");
const deleteAccountModal = document.getElementById("delete-account-modal");
const confirmDeleteAccount = document.getElementById("confirm-delete-account");
const cancelDeleteAccount = document.getElementById("cancel-delete-account");
const deleteAccountFinal = document.getElementById("delete-account-final");
const confirmDeleteFinal = document.getElementById("confirm-delete-account-final");
const cancelDeleteFinal = document.getElementById("cancel-delete-account-final");
const deleteAccountMessage = document.getElementById("delete-account-message");
const closeRegister = document.getElementById("close-register");
const registerModal = document.getElementById("register-modal");
const registerForm = document.getElementById("register-form");
const registerMessage = document.getElementById("register-message");
const registerSubmit = document.getElementById("register-submit");

const signinScreen = document.getElementById("signin-screen");
const loginButton = document.getElementById("login-button");
const signinForm = document.getElementById("signin-form");
const signinMessage = document.getElementById("signin-message");
const signinBack = document.getElementById("signin-back");

const newRegisterButton = document.getElementById("register-button");
const registerNicknameArea = document.getElementById("register-nickname-area");
const registerNickname = document.getElementById("register-nickname");

// 画面の切り替え
const loadedAssetGroups = new Set();

// 開いた画面の画像だけ読む。ストーリーや図鑑は、その画面に入るまで読み込まない。
function loadAssetGroup(group) {
  if (!group || loadedAssetGroups.has(group)) return;
  loadedAssetGroups.add(group);
  document
    .querySelectorAll(`[data-asset-group="${group}"]`)
    .forEach((element) => {
      element.classList.add("assets-ready");
    });
  document.querySelectorAll(`img[data-defer="${group}"]`).forEach((img) => {
    if (img.getAttribute("src") || !img.dataset.src) return;
    img.src = img.dataset.src;
  });
}

function settlePhoneViewport() {
  if (!document.documentElement.classList.contains("is-phone-landscape"))
    return;
  window.scrollTo(0, 0);
  window.syncPhoneFrame?.(true);
  requestAnimationFrame(() => {
    window.scrollTo(0, 0);
    window.syncPhoneFrame?.(true);
  });
}

function showScreen(screen) {
  const group = screen?.dataset.assetGroup;
  if (group) loadAssetGroup(group);
  firstView.hidden = true;
  landingScreen.hidden = true;
  loginScreen.hidden = true;
  guestScreen.hidden = true;
  homeScreen.hidden = true;
  signinScreen.hidden = true;

  screen.hidden = false;
  window.scrollTo(0, 0);
  if (screen === homeScreen) settlePhoneViewport();
  if (typeof updateDeepyOnScroll === "function") updateDeepyOnScroll();
  syncBgm();
  placeBgmToggle();
}

function openRequestedEntry() {
  const view = new URLSearchParams(location.search).get("view");
  if (view === "landing") showScreen(landingScreen);
  else if (view === "login") showScreen(loginScreen);
}

function openLanding(fromHome) {
  returnHomeFromLanding = fromHome;
  setDescendButton(fromHome);
  showScreen(landingScreen);
}

document.getElementById("open-landing").addEventListener("click", () => {
  openLanding(false);
});

document.getElementById("back-to-landing").addEventListener("click", () => {
  openLanding(false);
});

const descendButton = document.getElementById("descend-login");
const descendButtonImage = descendButton.querySelector("img");
const descendLoginSrc = "./LP画像/lp-button.webp";
const descendHomeSrc = "./LP画像/homeback-button.webp";
let returnHomeFromLanding = false;

function setDescendButton(fromHome) {
  descendButtonImage.src = fromHome ? descendHomeSrc : descendLoginSrc;
  descendButtonImage.alt = fromHome ? "ホームに戻る" : "地底に降りる";
}

descendButton.addEventListener("click", () => {
  if (returnHomeFromLanding) {
    returnHomeFromLanding = false;
    setDescendButton(false);
    showScreen(homeScreen);
    return;
  }
  showScreen(loginScreen);
  document.getElementById("login-heading").focus();
});

const deepyIntroButton = document.getElementById("open-deepy-intro");
const deepyIntro = document.getElementById("deepy-intro");
const deepyIntroDialog = deepyIntro.querySelector(".deepy-intro-dialog");

const deepyPrefersStill = window.matchMedia("(prefers-reduced-motion: reduce)");
const deepyCanHover = window.matchMedia("(hover: hover) and (pointer: fine)");

function updateDeepyIntroReady() {
  if (landingScreen.hidden) {
    deepyIntroButton.disabled = true;
    deepyIntroButton.classList.remove("is-ready");
    return;
  }
  const bottom = landingScreen.offsetTop + landingScreen.offsetHeight;
  const ready = window.scrollY + window.innerHeight >= bottom - 28;
  deepyIntroButton.disabled = !ready;
  deepyIntroButton.classList.toggle("is-ready", ready);
}

function updateDeepyDrift() {
  if (landingScreen.hidden || deepyPrefersStill.matches) {
    deepyIntroButton.style.transform = "";
    return;
  }
  const range = Math.max(landingScreen.offsetHeight - window.innerHeight, 1);
  const progress = Math.min(Math.max(window.scrollY / range, 0), 1);
  const trip = progress * 2;
  const goingLeft = Math.floor(trip) % 2 === 0;
  const along = trip - Math.floor(trip);
  const reach = Math.min(window.innerWidth * 0.46, 340);
  const x = (goingLeft ? -along : -(1 - along)) * reach;
  const y = Math.sin(along * Math.PI) * 48;
  const tilt = (goingLeft ? -1 : 1) * along * 8;
  deepyIntroButton.style.transform = `translate(${x}px, ${y}px) rotate(${tilt}deg)`;
}

function updateDeepyOnScroll() {
  updateDeepyIntroReady();
  updateDeepyDrift();
}

window.addEventListener("scroll", updateDeepyOnScroll, { passive: true });
window.addEventListener("resize", updateDeepyOnScroll);

let deepyIntroHideTimer = 0;

function openDeepyIntro() {
  if (deepyIntroButton.disabled) return;
  window.clearTimeout(deepyIntroHideTimer);
  const wasHidden = deepyIntro.hidden;
  if (wasHidden) deepyIntro.hidden = false;
  if (deepyIntro.classList.contains("is-open")) return;
  void deepyIntro.offsetWidth;
  requestAnimationFrame(() => {
    if (deepyIntroButton.disabled || deepyIntro.hidden) return;
    deepyIntro.classList.add("is-open");
  });
  deepyIntroButton.classList.add("is-playing");
  // DEEPYを暗い膜より手前に出す（css/lp-deepy-intro.css）
  document.body.classList.add("is-deepy-intro-open");
  if (wasHidden) deepyIntroDialog.focus();
}

function closeDeepyIntro() {
  if (deepyIntro.hidden) return;
  deepyIntroButton.classList.remove("is-playing");
  deepyIntro.classList.remove("is-open");
  document.body.classList.remove("is-deepy-intro-open");
  window.clearTimeout(deepyIntroHideTimer);
  deepyIntroHideTimer = window.setTimeout(() => {
    if (!deepyIntro.classList.contains("is-open")) deepyIntro.hidden = true;
  }, 1400);
  deepyIntroButton.focus();
}

deepyIntroButton.addEventListener("click", openDeepyIntro);

deepyIntro.addEventListener("click", (event) => {
  if (!event.target.closest("[data-close-intro]")) return;
  closeDeepyIntro();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || deepyIntro.hidden) return;
  closeDeepyIntro();
});

const floatIns = document.querySelectorAll(".float-in");
if (
  "IntersectionObserver" in window &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches
) {
  const floatObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-shown");
        floatObserver.unobserve(entry.target);
      }
    },
    { threshold: 0.35 },
  );
  floatIns.forEach((element) => floatObserver.observe(element));
} else {
  floatIns.forEach((element) => element.classList.add("is-shown"));
}

// 「ゲストとして遊ぶ」をクリック（1ブラウザ＝1ゲスト：既存データがあればそのまま復帰）
let pendingGuestDocData = null;
const PROFILE_CACHE_KEY = "deepys-profile";
let guestUserPromise = null;
let profilePrefetch = null;
let profilePrefetchUid = null;
let sessionVersion = 0;
let progressRevision = 0;
let friendshipWrites = Promise.resolve();
let pendingFriendshipDeltas = [];

function readProfileCache(uid) {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(PROFILE_CACHE_KEY) || "null",
    );
    if (!parsed || parsed.uid !== uid || !parsed.data) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function writeProfileCache(uid, data) {
  if (!uid || !data || auth.currentUser?.isAnonymous) return;
  const plain = {};
  Object.entries(data).forEach(([key, value]) => {
    if (key === "roomDecor" && Array.isArray(value)) {
      plain[key] = value;
      return;
    }
    if (key === "spaceHouses") {
      plain[key] = normalizeSpaceHouses(value);
      return;
    }
    if (key === "spaceItemRespawns" && value && typeof value === "object") {
      plain[key] = Object.fromEntries(
        Object.entries(value).filter(([, deadline]) =>
          Number.isFinite(deadline),
        ),
      );
      return;
    }
    if (
      value == null ||
      ["string", "number", "boolean"].includes(typeof value)
    ) {
      plain[key] = value;
      return;
    }
    if (
      Array.isArray(value) &&
      value.every((item) => typeof item === "string")
    ) {
      plain[key] = value;
    }
  });
  try {
    localStorage.setItem(
      PROFILE_CACHE_KEY,
      JSON.stringify({ uid, data: plain }),
    );
  } catch (error) {
    console.warn("プロフィールの端末保存に失敗:", error);
  }
}

function clearAccountStorage(uid) {
  clearProfileCache();
  if (!uid) return;
  try {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith("deepys-") && key.endsWith(`:${uid}`)) {
        keys.push(key);
      }
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    // 端末の保存を消せない場合も、サーバー上のアカウントは消す
  }
}

function showAccountActions(user) {
  const registered = Boolean(user && !user.isAnonymous);
  openRegister.hidden = registered;
  deleteAccountButton.hidden = !registered;
  const logoutLabel = registered ? "ログアウト" : "体験を終了する";
  logoutButton.querySelector(".topbar-account-label").textContent = logoutLabel;
  logoutButton.title = logoutLabel;
}

function clearProfileCache() {
  try {
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key) continue;
      if (
        key === PROFILE_CACHE_KEY ||
        (key.startsWith("deepys-") && key.endsWith(":local"))
      ) {
        keys.push(key);
      }
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    // 端末に保存できない環境では次回も通信で復元する
  }
}

function savedNickname(data) {
  const nickname = String(data?.nickname || "").trim();
  return nickname;
}

async function loadAccountProfile(user) {
  const cached = readProfileCache(user.uid);
  let remote = null;
  try {
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (snapshot.exists()) remote = snapshot.data();
  } catch (error) {
    console.warn("プロフィールの取得に失敗:", error);
  }

  const nickname =
    savedNickname(remote) ||
    String(user.displayName || "").trim() ||
    savedNickname(cached) ||
    "ゲスト";

  if (nickname !== "ゲスト" && user.displayName !== nickname) {
    updateProfile(user, { displayName: nickname }).catch(() => {});
  }

  return {
    ...createBlankUserData(),
    ...(cached || {}),
    ...(remote || {}),
    nickname,
  };
}

function prefetchProfile(user) {
  if (!user) return Promise.resolve(null);
  if (profilePrefetch && profilePrefetchUid === user.uid)
    return profilePrefetch;

  const cached = readProfileCache(user.uid);
  if (cached) pendingGuestDocData = cached;

  profilePrefetchUid = user.uid;
  const version = sessionVersion;
  const revision = progressRevision;
  profilePrefetch = getDoc(doc(db, "users", user.uid))
    .then((snapshot) => {
      if (
        version !== sessionVersion ||
        revision !== progressRevision ||
        auth.currentUser?.uid !== user.uid
      ) {
        return pendingGuestDocData;
      }
      if (snapshot.exists()) {
        const remote = snapshot.data();
        const nickname =
          savedNickname(remote) ||
          savedNickname(pendingGuestDocData) ||
          savedNickname(currentUserData) ||
          "ゲスト";
        pendingGuestDocData = withSavedFriendship(
          { ...remote, nickname },
          user.uid,
        );
        if (!user.isAnonymous) writeProfileCache(user.uid, pendingGuestDocData);
      }
      if (
        pendingGuestDocData &&
        currentUserId === user.uid &&
        !homeScreen.hidden
      ) {
        renderUserData(pendingGuestDocData);
        restoreFriendshipBadges();
      }
      return pendingGuestDocData;
    })
    .catch((error) => {
      console.warn("プロフィールの先読みに失敗:", error);
      return pendingGuestDocData;
    });
  return profilePrefetch;
}

// Firebase が保存済みのログイン状態を読み終わるまで待つ。
const authReady = auth.authStateReady();

function ensureGuestUser() {
  if (auth.currentUser?.isAnonymous) return Promise.resolve(auth.currentUser);
  if (!guestUserPromise) {
    const version = sessionVersion;
    guestUserPromise = authReady
      .then(async () => {
        if (version !== sessionVersion) return auth.currentUser;
        if (auth.currentUser && !auth.currentUser.isAnonymous) {
          await signOut(auth);
        }
        if (auth.currentUser?.isAnonymous) return auth.currentUser;
        const credential = await signInAnonymously(auth);
        if (version === sessionVersion) currentUserId = credential.user.uid;
        return credential.user;
      })
      .catch((error) => {
        guestUserPromise = null;
        throw error;
      });
  }
  return guestUserPromise;
}

function rememberAndEnter(user, userData, persist = true) {
  pendingGuestDocData = userData;
  if (persist && user && !user.isAnonymous)
    writeProfileCache(user.uid, userData);
  showAccountActions(user);
  enterHomeWithUser(user.uid, userData);
}

// ログインか新規登録のあと、潜ってからホームへ入る。
async function enterAfterLogin(user, userData, persist = true) {
  if (!homeScreen.hidden && currentUserId === user.uid) {
    rememberAndEnter(user, userData, persist);
    return;
  }
  const token = beginDescent(true);
  const version = sessionVersion;
  pendingGuestDocData = userData;
  if (persist && user && !user.isAnonymous)
    writeProfileCache(user.uid, userData);
  showAccountActions(user);
  enterHomeWithUser(user.uid, userData);
  await waitForDescent();
  if (
    token !== descentGeneration ||
    version !== sessionVersion ||
    auth.currentUser?.uid !== user.uid
  ) {
    if (token === descentGeneration) cancelDescent();
    return;
  }
  await finishDescent();
}

guestButton.addEventListener("click", () => {
  sessionVersion += 1;
  // ゲストは毎回はじめに戻る。前の人の名前や進み具合は引き継がない
  guestName.value = "";
  resetPlayMemory();
  showScreen(guestScreen);
  guestName.focus();

  ensureGuestUser().catch((error) => {
    console.error("ゲストログイン確認エラー:", error);
  });
});

// 「もどる」をクリック
backButton.addEventListener("click", () => {
  showScreen(loginScreen);
});

// ゲスト登録
guestForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const nickname = guestName.value.trim();

  if (!nickname) {
    alert("ニックネームを入力してね！");
    return;
  }

  const submitButton = guestForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;

  try {
    // 名前入力中に始めておいたログインを使う。未完了ならここだけ待つ
    // ゲスト情報はアカウント登録まで保存しない
    const user = await ensureGuestUser();
    const userData = {
      nickname,
      avatar: "pink",
      friendshipPoints: 0,
      bio: "地底でのんびり暮らしてます。よろしくお願いします！",
      tags: ["デザイン", "カフェ巡り", "音楽"],
      houseLocation: "第3層・右下エリア",
      isOnline: true,
      lastActiveMs: Date.now(),
    };

    currentUserData = createBlankUserData();
    rememberAndEnter(user, userData, false);
  } catch (error) {
    console.error("ゲスト登録エラー:", error);
    alert("登録に失敗しました。コンソールを確認してね。");
  } finally {
    submitButton.disabled = false;
  }
});

logoutButton.addEventListener("click", () => {
  const confirmed = confirm(
    "ログアウトしますか？\n" +
      "ゲストのまま終了すると、進み具合は保存されません。",
  );

  if (!confirmed) return;

  stopCamera();
  const user = auth.currentUser;
  const registered = Boolean(user && !user.isAnonymous);
  const presence = registered
    ? sendPresenceHeartbeat(false)
    : Promise.resolve();
  sessionVersion += 1;
  clearProfileCache();
  resetPlayMemory();
  guestName.value = "";
  homeNickname.textContent = "ゲストさん";
  returnToTop();
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }

  const ending = !user
    ? Promise.resolve()
    : user.isAnonymous
      ? user.delete()
      : presence
          .catch((error) => {
            console.warn("オンライン状態の更新に失敗:", error);
          })
          .then(() => signOut(auth));

  ending.catch((error) => {
    console.error("ログアウトエラー:", error);
    return signOut(auth).catch(() => {});
  });
});

let deletionUid = null;

deleteAccountButton.addEventListener("click", () => {
  const user = auth.currentUser;
  if (!user || user.isAnonymous || deleteAccountFinal.open) return;
  deletionUid = user.uid;
  deleteAccountMessage.textContent = "";
  deleteAccountModal.showModal();
});

cancelDeleteAccount.addEventListener("click", () => deleteAccountModal.close());
cancelDeleteFinal.addEventListener("click", () => deleteAccountFinal.close());

for (const dialog of [deleteAccountModal, deleteAccountFinal]) {
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog || confirmDeleteFinal.disabled) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

deleteAccountFinal.addEventListener("cancel", (event) => {
  if (confirmDeleteFinal.disabled) event.preventDefault();
});

confirmDeleteAccount.addEventListener("click", () => {
  if (!deleteAccountModal.open) return;
  deleteAccountModal.close();
  if (auth.currentUser?.uid === deletionUid) deleteAccountFinal.showModal();
});

confirmDeleteFinal.addEventListener("click", async () => {
  if (!deleteAccountFinal.open || confirmDeleteFinal.disabled) return;
  const user = auth.currentUser;
  if (!user || user.isAnonymous || user.uid !== deletionUid) {
    deleteAccountFinal.close();
    return;
  }

  confirmDeleteFinal.disabled = true;
  cancelDeleteFinal.disabled = true;
  deleteAccountMessage.textContent = "消しています...";

  const uid = user.uid;
  try {
    try {
      const postsQuery = query(
        collection(db, "posts"),
        where("uid", "==", uid),
      );
      const posts = await getDocs(postsQuery);
      await Promise.all(posts.docs.map((snapshot) => deleteDoc(snapshot.ref)));
    } catch (error) {
      console.warn("投稿の削除に失敗:", error);
    }

    try {
      await deleteDoc(doc(db, "simpyRhythmScores", uid));
    } catch (error) {
      console.warn("ミニゲーム記録の削除に失敗:", error);
    }

    await runTransaction(db, async (transaction) => {
      const profile = doc(db, "users", uid);
      const snapshot = await transaction.get(profile);
      if (snapshot.data()?.roomPhotoVersion)
        transaction.delete(doc(db, "roomPhotos", uid));
      transaction.delete(profile);
    });
    clearAccountStorage(uid);
    await user.delete();

    stopCamera();
    sessionVersion += 1;
    resetPlayMemory();
    guestName.value = "";
    homeNickname.textContent = "ゲストさん";
    deleteAccountFinal.close();
    deleteAccountMessage.textContent = "";
    returnToTop();
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  } catch (error) {
    console.error("アカウント削除エラー:", error);
    deleteAccountMessage.textContent =
      error.code === "auth/requires-recent-login"
        ? "もう一度ログインしてから、アカウントを消してね。"
        : "消せませんでした。もう一度試してね。";
  } finally {
    confirmDeleteFinal.disabled = false;
    cancelDeleteFinal.disabled = false;
  }
});

let registerMode = "guest";

// ホーム画面から登録する場合
openRegister.addEventListener("click", () => {
  registerMode = "guest";

  // ゲストはすでにニックネームがある
  registerNicknameArea.hidden = true;
  registerNickname.required = false;

  registerMessage.textContent = "";
  loadAssetGroup("login");
  registerModal.hidden = false;

  document.getElementById("register-email").focus();
});

// 最初から新規登録する場合
newRegisterButton.addEventListener("click", () => {
  registerMode = "new";

  // 新規登録ではニックネームを入力
  registerNicknameArea.hidden = false;
  registerNickname.required = true;

  registerMessage.textContent = "";
  loadAssetGroup("login");
  registerModal.hidden = false;

  registerNickname.focus();
});

// ポップアップを閉じる
closeRegister.addEventListener("click", () => {
  registerModal.hidden = true;
});

// ポップアップの外側をクリックしたら閉じる
registerModal.addEventListener("click", (event) => {
  if (event.target === registerModal) {
    registerModal.hidden = true;
  }
});

// ゲストアカウントを正式登録
registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = document.getElementById("register-email").value.trim();
  const password = document.getElementById("register-password").value;
  const nickname = registerNickname.value.trim();

  registerSubmit.disabled = true;
  registerMessage.textContent = "登録中...";

  try {
    await authReady;
    let user;

    if (registerMode === "guest") {
      // ゲストのデータを引き継いで正式登録
      user = auth.currentUser;

      if (!user || !user.isAnonymous) {
        throw new Error("ゲストとして参加してから登録してね。");
      }

      const credential = EmailAuthProvider.credential(email, password);

      await linkWithCredential(user, credential);
      user = auth.currentUser;
    } else {
      // 最初から新規登録
      if (!nickname) {
        throw new Error("ニックネームを入力してね。");
      }

      const userCredential = await createUserWithEmailAndPassword(
        auth,
        email,
        password,
      );

      user = userCredential.user;
    }

    const userData =
      registerMode === "guest"
        ? { ...currentUserData, isOnline: true, lastActiveMs: Date.now() }
        : {
            nickname,
            avatar: "pink",
            friendshipPoints: 0,
            bio: "地底でのんびり暮らしてます。よろしくお願いします！",
            tags: ["デザイン", "カフェ巡り", "音楽"],
            houseLocation: "第3層・右下エリア",
            isOnline: true,
            lastActiveMs: Date.now(),
          };

    await setDoc(
      doc(db, "users", user.uid),
      {
        ...userData,
        createdAt: serverTimestamp(),
      },
      { merge: true },
    );
    if (userData.nickname) {
      await updateProfile(user, { displayName: userData.nickname }).catch(
        () => {},
      );
    }

    registerModal.hidden = true;
    registerForm.reset();
    registerMessage.textContent = "";
    await enterAfterLogin(user, userData);
    touchMelodyProfile();
  } catch (error) {
    console.error("登録エラー:", error);

    if (error.code === "auth/email-already-in-use") {
      registerMessage.textContent =
        "このメールアドレスはすでに登録されているよ。";
    } else if (error.code === "auth/weak-password") {
      registerMessage.textContent = "パスワードをもう少し長くしてね。";
    } else if (error.code === "auth/invalid-email") {
      registerMessage.textContent = "メールアドレスを確認してね。";
    } else {
      registerMessage.textContent = error.message || "登録できませんでした。";
    }
  } finally {
    registerSubmit.disabled = false;
  }
});

// 保存済みセッションがない場合のメールログイン。
loginButton.addEventListener("click", () => {
  signinMessage.textContent = "";
  showScreen(signinScreen);
  document.getElementById("signin-email").focus();
});

// もどるボタン
signinBack.addEventListener("click", () => {
  showScreen(loginScreen);
});

// メールアドレス＋パスワードでログイン
signinForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const version = ++sessionVersion;

  const email = document.getElementById("signin-email").value.trim();
  const password = document.getElementById("signin-password").value;
  const submitButton = document.getElementById("signin-submit");

  submitButton.disabled = true;
  signinMessage.textContent = "ログイン中...";

  try {
    await authReady;
    // Firebase Authenticationでログイン
    const userCredential = await signInWithEmailAndPassword(
      auth,
      email,
      password,
    );

    const user = userCredential.user;
    guestUserPromise = null;
    profilePrefetch = null;
    profilePrefetchUid = null;
    const initial = await loadAccountProfile(user);

    if (version !== sessionVersion || auth.currentUser?.uid !== user.uid)
      return;

    signinForm.reset();
    signinMessage.textContent = "";
    await enterAfterLogin(user, initial, true);
    prefetchProfile(user);
  } catch (error) {
    console.error("ログインエラー:", error);
    signinMessage.textContent =
      "ログインできませんでした。メールアドレスとパスワードを確認してね。";
  } finally {
    submitButton.disabled = false;
  }
});

// =========================================
// 地底のナビゲーションと共通ステータス
// =========================================
const navItems = document.querySelectorAll(".home-nav button[data-view]");
const homeViewContent = document.getElementById("home-view-content");
const spaceViewContent = document.getElementById("space-view-content");
const cameraViewContent = document.getElementById("camera-view-content");
const storyViewContent = document.getElementById("story-view-content");
const simpyStoryView = document.getElementById("simpy-story-view");
const nasupyStoryView = document.getElementById("nasupy-story-view");
const hitopyStoryView = document.getElementById("hitopy-story-view");
let activeStoryId = "chippy";
let rhythmTheme = "music";
const zukanViewContent = document.getElementById("zukan-view-content");
const diagnosisViewContent = document.getElementById("diagnosis-view-content");
const zukanNote = document.getElementById("zukan-note");
const topbarTitleArea = document.getElementById("topbar-title-area");
const topbarAvatar = document.getElementById("topbar-avatar");
const onlineCountEl = document.getElementById("online-count");
const friendshipValueEl = document.getElementById("friendship-value");
const friendshipSaveStatus = document.getElementById("friendship-save-status");

let currentUserId = null;

function createBlankUserData() {
  return {
    nickname: "ゲスト",
    avatar: "pink",
    friendshipPoints: 0,
    bio: "地底でのんびり暮らしてます。よろしくお願いします！",
    tags: ["デザイン", "カフェ巡り", "音楽"],
    houseLocation: "まだ家がありません",
    spaceHouses: [],
  };
}

function resetPlayMemory() {
  currentUserId = null;
  openZukanId = null;
  pendingGuestDocData = null;
  guestUserPromise = null;
  profilePrefetch = null;
  profilePrefetchUid = null;
  currentUserData = createBlankUserData();
  friendshipWrites = Promise.resolve();
  pendingFriendshipDeltas = [];
  friendshipSaveStatus.textContent = "";
  badgeDialog.close();
  space.reset();
  stopMelodyPlayback();
  stopRhythmGame();
  stopMelodyRanking();
  stopNasupyGame();
}

let currentUserData = createBlankUserData();
let unsubscribeOnlineUsers = null;
let heartbeatTimer = null;
let latestUsersDocs = [];

const ONLINE_TIMEOUT_MS = 90 * 1000;

let undergroundView = "home";
const PENDING_ACTIVITY_KEY = "deepys-pending-activity-items";
let activityClaimNoteTimer = 0;

function loadPendingActivityItems() {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(PENDING_ACTIVITY_KEY) || "[]",
    );
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((item) => {
      const source = item?.source;
      if (source !== "camera" && source !== "diagnosis") return [];
      const reward = getActivityRewardItem(item.id);
      if (!reward) return [];
      const { id, name, image } = reward;
      return [{ source, id, name, image }];
    });
  } catch {
    return [];
  }
}

let pendingActivityItems = loadPendingActivityItems();

function savePendingActivityItems() {
  sessionStorage.setItem(
    PENDING_ACTIVITY_KEY,
    JSON.stringify(pendingActivityItems),
  );
}

function renderActivityClaim() {
  const button = document.getElementById("activity-claim");
  const count = document.getElementById("activity-claim-count");
  if (!button || !count) return;
  const total = pendingActivityItems.length;
  const onRewardScreen = undergroundView === "camera";
  button.hidden = !onRewardScreen;
  if (!onRewardScreen) {
    const note = document.getElementById("activity-claim-note");
    if (note) note.hidden = true;
    document.getElementById("activity-claim-total")?.close();
  }
  button.classList.toggle("is-ready", total > 0);
  button.setAttribute(
    "aria-label",
    total > 0
      ? `たまっているアイテムを${total}個もらう`
      : "もらえるアイテムはまだない",
  );
  count.hidden = total === 0;
  count.textContent = String(total);
  placeCameraActivityClaim();
}

// ホーム画面内のサブビュー切り替え（ホーム / 交流スペース）
function switchUndergroundView(viewName, { visitCharacterId } = {}) {
  if (viewName === "home" || viewName === "diagnosis") loadAssetGroup("home");
  if (viewName === "story") loadAssetGroup(activeStoryId);
  else if (viewName !== "home") loadAssetGroup(viewName);
  undergroundView = viewName;
  if (viewName !== "story" || activeStoryId !== "chippy") cancelChippyReveal();
  if (viewName !== "story") {
    hideStoryItemReward();
    cancelStoryThanks();
  }
  if (viewName !== "space") space.leave();
  homeScreen.classList.toggle(
    "is-home",
    viewName === "home" || viewName === "diagnosis",
  );
  homeScreen.classList.toggle("camera-mode", viewName === "camera");
  homeScreen.classList.toggle("space-mode", viewName === "space");
  homeScreen.classList.toggle("story-mode", viewName === "story");
  homeScreen.classList.toggle("zukan-mode", viewName === "zukan");
  navItems.forEach((btn) => {
    const isCurrent =
      btn.dataset.view === viewName ||
      (viewName === "story" && btn.dataset.view === "home");
    btn.classList.toggle("active", isCurrent);
    if (isCurrent) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  });

  homeViewContent.hidden = viewName !== "home";
  spaceViewContent.hidden = viewName !== "space";
  cameraViewContent.hidden = viewName !== "camera";
  const showingStory = viewName === "story";
  if (!(showingStory && activeStoryId === "simpy")) stopMelodyPlayback();
  if (!(showingStory && activeStoryId === "hitopy")) stopRhythmGame();
  if (!(showingStory && activeStoryId === "nasupy")) closeNasupyHint();
  if (storyViewContent) {
    storyViewContent.hidden = !(showingStory && activeStoryId === "chippy");
  }
  if (simpyStoryView) {
    simpyStoryView.hidden = !(showingStory && activeStoryId === "simpy");
  }
  if (nasupyStoryView) {
    nasupyStoryView.hidden = !(showingStory && activeStoryId === "nasupy");
  }
  if (hitopyStoryView) {
    hitopyStoryView.hidden = !(showingStory && activeStoryId === "hitopy");
  }
  if (zukanViewContent) zukanViewContent.hidden = viewName !== "zukan";
  if (diagnosisViewContent)
    diagnosisViewContent.hidden = viewName !== "diagnosis";
  if (viewName === "zukan") renderZukan();

  if (viewName === "space") {
    space.enter(visitCharacterId);
    if (topbarTitleArea) topbarTitleArea.textContent = "";
  } else if (viewName === "camera") {
    if (topbarTitleArea)
      topbarTitleArea.textContent = "地底の思い出を写真に残そう。";
  } else if (topbarTitleArea) {
    topbarTitleArea.textContent = "";
  }

  if (viewName === "home") {
    updateHitopyPortrait();
    syncFriendshipPill();
  }
  renderActivityClaim();
  syncBgm();
  placeBgmToggle();
}

navItems.forEach((btn) => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.view;
    if (view === "landing") {
      openLanding(true);
      return;
    }
    if (
      view === "home" ||
      view === "space" ||
      view === "camera" ||
      view === "zukan" ||
      view === "diagnosis"
    ) {
      switchUndergroundView(view);
      if (view !== "camera") stopCamera();
    } else {
      alert("この画面は現在準備中です！");
    }
  });
});

const chippyStoryLines = [
  "やあ！　ぼくはCHIPPY。",
  "仕事は土吸収員。じゃまな土をこのホースですーって吸い込んで、家や道を作ってるんだ。",
  "今日の依頼は、道の土にまぎれたクリスタルを見つけること。誰かが落とした、キラキラなんだ。",
  "それじゃ、クリスタルを探しに行こう！",
  "土のかたまりが三つあるけど、見た目はどれも同じ。花や果実が埋まってることもあるよ。",
  "土をクリックすると、ぼくがすーって吸い込む。クリスタルが出てきたら、クリアだ！",
  "準備はいいかな。ゲームスタートを押して、いっしょに探そう。",
];
const CHIPPY_SCENE_LINE = 4;

const chippyItemArt = {
  crystal: "./images/chippy-crystal.webp",
  flower: "./images/chippy-flower.webp",
  fruit: "./images/chippy-fruit.webp",
};

const chippyDialogueText = document.getElementById("chippy-dialogue-text");
const chippyDialogueNext = document.getElementById("chippy-dialogue-next");
const chippyDialogue = document.getElementById("chippy-dialogue");
const chippyStoryBack = document.getElementById("chippy-story-back");
const chippyStoryPrev = document.getElementById("chippy-story-prev");
const chippyGame = document.getElementById("chippy-game");
const chippyGameStart = document.getElementById("chippy-game-start");
const chippyClearPanel = document.getElementById("chippy-clear-panel");
const chippyReplay = document.getElementById("chippy-replay");
const chippyFinish = document.getElementById("chippy-finish");
const chippyFinishMessage = document.getElementById("chippy-finish-message");
const chippyFinishHome = document.getElementById("chippy-finish-home");
let chippyStoryIndex = 0;
let chippyGameStarted = false;
let chippyCleared = false;
let chippyShowingClear = false;
let chippyRevealToken = 0;

function progressCanBeSaved() {
  return Boolean(
    currentUserId && auth.currentUser && !auth.currentUser.isAnonymous,
  );
}

function storyClearStorageKey(field, uid = currentUserId) {
  return `deepys-${field.replace(/Cleared$/, "")}-cleared:${uid || "local"}`;
}

function readLegacyFriendship(uid = currentUserId) {
  if (!uid || auth.currentUser?.uid !== uid || auth.currentUser.isAnonymous)
    return {};
  try {
    const clears = {};
    for (const field of STORY_CLEAR_FIELDS) {
      if (localStorage.getItem(storyClearStorageKey(field, uid)) === "1")
        clears[field] = true;
    }
    return { points: localStorage.getItem(`deepys-friendship:${uid}`), clears };
  } catch {
    return {};
  }
}

function withSavedFriendship(data, uid = currentUserId) {
  return {
    ...(data || {}),
    friendshipPoints: friendshipPoints(data || {}, readLegacyFriendship(uid)),
  };
}

function shownFriendshipPoints(points) {
  return pendingFriendshipDeltas.reduce(
    (score, change) => clampFriendshipPoints(score + change.delta),
    points,
  );
}

function updateTopbarText(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

function syncFriendshipPill() {
  const points = friendshipPoints(currentUserData, readLegacyFriendship());
  currentUserData.friendshipPoints = points;
  const shown = shownFriendshipPoints(points);
  updateTopbarText(friendshipValueEl, `${shown}%`);
  if (!zukanViewContent.hidden) renderZukan();
  return shown;
}

const badgeDialog = document.getElementById("friendship-badge");
badgeDialog.addEventListener("keydown", (event) => event.stopPropagation());

const badgeNote = document.getElementById("badge-note");
const boothStart = Date.parse("2026-12-13T00:00:00+09:00");
const boothEnd = Date.parse("2027-01-25T00:00:00+09:00");
let badgeNoteTimer;

function updateBadgeNote() {
  clearTimeout(badgeNoteTimer);
  const now = Date.now();
  badgeNote.hidden = now < boothStart || now >= boothEnd;
  if (badgeNote.hidden) badgeDialog.removeAttribute("aria-describedby");
  else badgeDialog.setAttribute("aria-describedby", badgeNote.id);

  if (now < boothEnd) {
    const next = now < boothStart ? boothStart : boothEnd;
    badgeNoteTimer = setTimeout(
      updateBadgeNote,
      Math.min(next - now, 86400000),
    );
  }
}

badgeDialog.addEventListener("close", () => clearTimeout(badgeNoteTimer));

function showFriendshipBadge(milestone, count) {
  updateBadgeNote();
  const image = badgeDialog.querySelector(".story-item-reward-item");
  image.src = FRIENDSHIP_BADGE.image;
  image.alt = FRIENDSHIP_BADGE.name;
  badgeDialog.querySelector("strong").textContent =
    `友情ポイント${milestone}%達成！`;
  badgeDialog.querySelector(".badge-name").textContent =
    `${FRIENDSHIP_BADGE.name}${count > 1 ? " ×" + count : ""}をゲット！`;
  if (!badgeDialog.open) badgeDialog.showModal();
}

function restoreFriendshipBadges() {
  if (
    Math.floor(currentUserData.friendshipPoints / 100) <=
    (currentUserData.friendshipBadges ?? 0)
  )
    return;
  applyFriendshipDelta(0).saved.catch((error) =>
    console.error("バッジの保存エラー:", error),
  );
}

function applyFriendshipDelta(delta, { storyField, preview = false } = {}) {
  const uid = currentUserId;
  const version = sessionVersion;
  const sameSession = () =>
    version === sessionVersion &&
    uid === currentUserId &&
    auth.currentUser?.uid === uid;
  const apply = (result) => {
    progressRevision += 1;
    Object.assign(currentUserData, result.fields);
    if (pendingGuestDocData) Object.assign(pendingGuestDocData, result.fields);
    syncFriendshipPill();
    if (result.newBadges) {
      space.renderItems();
      showFriendshipBadge(result.badgeMilestone, result.newBadges);
    }
    if (result.fields.chippyCleared) updateHitopyPortrait();
    if (progressCanBeSaved()) {
      writeProfileCache(uid, currentUserData);
      if (storyField) {
        try {
          localStorage.setItem(storyClearStorageKey(storyField, uid), "1");
        } catch {
          // 端末に保存できない場合も、Firestore の結果は反映する。
        }
      }
    }
    return result;
  };

  if (!progressCanBeSaved()) {
    const change = apply(
      friendshipChange(currentUserData, {}, delta, storyField),
    );
    return { delta: change.delta, saved: Promise.resolve(change) };
  }

  // 画面にはすぐ反映し、プロフィールと図鑑には確定した値を使う。
  const pending = preview ? { delta } : null;
  let visibleDelta = 0;
  if (pending) {
    const before = shownFriendshipPoints(currentUserData.friendshipPoints);
    pendingFriendshipDeltas.push(pending);
    friendshipSaveStatus.textContent = "";
    visibleDelta = syncFriendshipPill() - before;
  }
  const removePreview = () => {
    if (pending)
      pendingFriendshipDeltas = pendingFriendshipDeltas.filter(
        (change) => change !== pending,
      );
  };

  const write = friendshipWrites.then(async () => {
    if (!sameSession()) return null;
    const legacy = readLegacyFriendship(uid);
    const userRef = doc(db, "users", uid);
    return runTransaction(db, async (transaction) => {
      const snapshot = await transaction.get(userRef);
      if (!sameSession()) return null;
      const change = friendshipChange(
        snapshot.data() || {},
        legacy,
        delta,
        storyField,
      );
      transaction.set(userRef, change.fields, { merge: true });
      return change;
    });
  });
  const saved = write.then(
    (result) => {
      removePreview();
      return sameSession() && result ? apply(result) : null;
    },
    (error) => {
      removePreview();
      if (pending && sameSession()) {
        syncFriendshipPill();
        friendshipSaveStatus.textContent = "友情ポイントを保存できませんでした";
      }
      throw error;
    },
  );
  friendshipWrites = saved.catch(() => {});
  return { delta: visibleDelta, saved };
}

function awardStoryFriendship(storyField, message, onSaved) {
  const version = sessionVersion;
  applyFriendshipDelta(STORY_FRIENDSHIP_REWARD, { storyField })
    .saved.then((result) => {
      if (version === sessionVersion && result)
        onSaved?.(result.fields.friendshipPoints);
    })
    .catch((error) => {
      console.error("友情ポイントの保存エラー:", error);
      if (version === sessionVersion && message) {
        message.textContent =
          "クリア！ 友情ポイントを保存できませんでした。接続を確認して、もう一度遊んでね。";
      }
    });
}

let openZukanId = null;

const zukanEntries = [
  {
    id: "deepy",
    name: "DEEPY",
    kana: "ディーピー",
    image: "./images/deepy.webp",
    fullImage: "./images/deepy-2.webp",
    signatureImage: "./images/deepy-sign.webp",
    occupation: "地底の案内人",
    likes: "地上に関する本、文化",
    found: "地底に着いた日",
    note: "地上から来た人を、地底の暮らしへ案内する。ガイドブックをいつも持っている。",
    tool: "青いガイドブック",
    surprise: "案内の途中で、自分も知らない道を見つけることがある。",
    memo: "ガイドブックのうしろには、まだ白いページが残っている。",
  },
  {
    id: "chippy",
    name: "CHIPPY",
    kana: "チッピー",
    image: "./images/green.webp",
    lockedImage: "./images/zukan-locked-chippy.webp",
    unlockField: "chippyCleared",
    unlockHint: "ホームで土にかくれたクリスタルを見つけよう。",
    signatureImage: "./images/chippy-sign.webp",
    occupation: "土吸収員",
    likes: "きれいな鉱物。とくにクリスタル",
    found: "上層の道ぞい",
    note: "地底で家を作るために、土を除去する仕事をしている。力持ちで、まっすぐな性格。",
    tool: "土を吸い込むホース",
    surprise: "落とし物を見つけると、道作りの手を止めて探してしまう。",
    memo: "道の土にまぎれていたクリスタルは、誰かが落としたものだった。",
  },
  {
    id: "simpy",
    name: "SIMPY",
    kana: "シンピー",
    image: "./images/pink.webp",
    lockedImage: "./images/zukan-locked-simpy.webp",
    unlockField: "simpyCleared",
    unlockHint: "ホームで聴いた音を順番にならべて、曲を完成させよう。",
    signatureImage: "./images/simpy-sign.webp",
    occupation: "音の採集家",
    likes: "不思議な音、鈴、音楽、静かな場所、古い楽器",
    found: "音の多い中層",
    note: "地底に響くいろんな音を集めている。歌うことや音楽が大好き。",
    tool: "音を集めるための道具",
    surprise: "にぎやかな音だけでなく、とても静かな音も集めている。",
    memo: "集めた音を、夜になるとひとりで歌い返している。",
  },
  {
    id: "nasupy",
    name: "NASUPY",
    kana: "ナスピー",
    image: "./images/purple.webp",
    lockedImage: "./images/zukan-locked-nasupy.webp",
    unlockField: "nasupyCleared",
    unlockHint: "ホームの調合ゲームで、くすりを作ろう。",
    signatureImage: "./images/nasupy-sign.webp",
    occupation: "植物の医者",
    likes: "植物、激辛調理",
    found: "深層の植え込み",
    note: "地底の植物たちの健康を守るお医者さん。植物と話せる。",
    tool: "虫めがね",
    surprise: "診た植物に、ひとつずつ名前をつけてしまう。",
    memo: "植物の具合は、声の小ささでわかってしまう。",
  },
  {
    id: "hitopy",
    name: "HITOPY",
    kana: "ヒトピー",
    image: "./images/white.webp",
    lockedImage: "./images/zukan-locked-hitopy.webp",
    unlockField: "hitopyCleared",
    unlockHint: "ホームのリズムゲームで、家を完成させよう。",
    signatureImage: "./images/hitopy-sign.webp",
    occupation: "建築家",
    likes: "海、海洋生物",
    found: "建設現場",
    note: "地底に素敵な家を建てるのが夢。みんなの暮らしをつなぐ建築家。",
    tool: "ポケットに入った道具",
    surprise: "完成した家より、まだ建っていない家の話が好き。",
    memo: "家を建てる前に、地層のリズムをひとりで何度も確かめる。",
  },

  {
    id: "stappy",
    name: "STAPPY",
    kana: "スタッピー",
    image: "./images/stappy.webp",
    lockedImage: "./images/zukan-locked-stappy.webp",
    unlockField: "photoTaken",
    unlockHint: "地底カメラで写真を1枚撮ろう。",
    signatureImage: "./images/stappy-sign.webp",
    occupation: "カリスマ",
    likes: "光るもの、かわいいもの",
    personality:
      "ギャルマインド。基本的に明るくポジティブだけど、こだわりは強め。人の良いところを見つけて褒める、陽のギャル。",
    note: "地底のインフルエンサー兼デザイナー。DEEPYたちのチャームポイントになる服や、流行のアイテムを生み出している。",
    tool: "自分の作品をデコるための道具",
    surprise: "趣味で始めたデコが、人に頼まれるうちに仕事になった。",
    memo: "地底人が身に着けているアイテムは、すべてスタッピーが作っている。",
  },
  {
    id: "zarpy",
    name: "ZARPY",
    kana: "ザーピー",
    image: "./images/zarppy.webp",
    lockedImage: "./images/zukan-locked-zarpy.webp",
    unlockField: "diagnosisCompleted",
    unlockHint: "地底人診断に答えて、結果を見てみよう。",
    signatureImage: "./images/zarpy-sign.webp",
    occupation: "ザーファー",
    likes: "化石、ザーフボード",
    personality:
      "「楽しそう！」と思ったことに熱中するタイプ。原動力は自分の好奇心。人懐っこく、人と話すことでエネルギーがもらえる。肯定的で、まず自分から話しかける。",
    note: "DEEPYの友達。地底でできる砂のサーフィンを仕事にしている。",
    tool: "ザーフボード",
    surprise: "地底に海はまだないので、砂の上でサーフィンをしている。",
    memo: "地上の海を、いつか地底にも作るのが夢。小さいころからDEEPYに地上の話を聞いていて、海が地上の7割を占めると知ってから、この遊びを考えた。",
  },
];

function recordZukanDiscovery(field) {
  if (!currentUserId || currentUserData[field]) return;
  const fields = { [field]: true };
  progressRevision += 1;
  Object.assign(currentUserData, fields);
  if (pendingGuestDocData) Object.assign(pendingGuestDocData, fields);
  if (!progressCanBeSaved()) return;

  writeProfileCache(currentUserId, currentUserData);
  setDoc(doc(db, "users", currentUserId), fields, { merge: true }).catch(
    (error) => {
      console.warn("図鑑の発見記録を保存できませんでした:", error);
    },
  );
}

diagnosisViewContent.addEventListener("deepys:diagnosis-completed", () => {
  recordZukanDiscovery("diagnosisCompleted");
  presentActivityReward("diagnosis");
});

diagnosisViewContent.addEventListener("deepys:diagnosis-visit", (event) => {
  switchUndergroundView("space", {
    visitCharacterId: event.detail.characterId,
  });
});

function isZukanEntryUnlocked(entry, legacyClears) {
  const field = entry.unlockField;
  return !field || Boolean(currentUserData[field] || legacyClears?.[field]);
}

function renderZukan() {
  if (!zukanNote) return;
  if (openZukanId && zukanEntries.some((entry) => entry.id === openZukanId)) {
    renderZukanFile(openZukanId);
    return;
  }
  openZukanId = null;
  renderZukanIndex();
}

function renderZukanIndex() {
  zukanNote.classList.add("field-note--album");
  zukanNote.replaceChildren();
  const header = document.createElement("header");
  header.className = "field-album-header";
  header.innerHTML = `
    <h2><img src="./images/zukan-title.svg" alt="地底調査ノート" width="558" height="153" /></h2>
  `;

  const albumBody = document.createElement("div");
  albumBody.className = "field-album-body";
  const sheet = document.createElement("div");
  sheet.className = "field-sticker-sheet";
  sheet.innerHTML = `
    <img class="field-album-item" data-item="crystal" src="${chippyItemArt.crystal}" alt="" />
    <img class="field-album-item" data-item="mushroom" src="${nasupyArt("nasupy-item01.webp")}" alt="" />
    <img class="field-album-item" data-item="flower" src="${chippyItemArt.flower}" alt="" />
    <img class="field-album-item" data-item="fruit" src="${chippyItemArt.fruit}" alt="" />
    <img class="field-album-item" data-item="leaf" src="${nasupyArt("nasupy-item03.webp")}" alt="" />
    <img class="field-album-item" data-item="lamp" src="${nasupyArt("nasupy-item06.webp")}" alt="" />
  `;
  const legacyClears = readLegacyFriendship().clears;
  zukanEntries.forEach((entry) => {
    const unlocked = isZukanEntryUnlocked(entry, legacyClears);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "field-sticker";
    button.dataset.character = entry.id;
    button.classList.toggle("is-locked", !unlocked);
    if (!unlocked)
      button.setAttribute("aria-label", `未発見。${entry.unlockHint}`);
    const image = unlocked
      ? (entry.fullImage ?? entry.image)
      : entry.lockedImage;
    button.innerHTML = `
      <span class="field-full-art"><img src="${image}" alt="" /></span>
      <span class="field-sticker-label">
        <span class="field-sticker-name">${unlocked ? entry.name : "未発見"}</span>
        ${unlocked && entry.kana ? `<span class="field-sticker-kana">${entry.kana}</span>` : ""}
      </span>
    `;
    button.addEventListener("click", () => {
      openZukanId = entry.id;
      renderZukanFile(entry.id);
      zukanNote.scrollTop = 0;
      zukanNote.querySelector(".field-back").focus();
    });
    sheet.append(button);
  });
  albumBody.append(sheet);
  zukanNote.append(header, albumBody);
}

function renderZukanFile(entryId) {
  const entry = zukanEntries.find((item) => item.id === entryId);
  if (!entry || !zukanNote) return;
  zukanNote.classList.remove("field-note--album");
  zukanNote.replaceChildren();

  const back = document.createElement("button");
  back.type = "button";
  back.className = "field-back";
  back.innerHTML = `
    <svg aria-hidden="true" focusable="false" width="14" height="18" viewBox="3 0 18 24"
      fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 18V6a3 3 0 0 1 3-3h11v18H8a3 3 0 0 1 0-6h11M9 3v12M12 7h4M8 18h8" />
    </svg>
    <span>ノートにもどる</span>
  `;
  back.addEventListener("click", () => {
    openZukanId = null;
    renderZukanIndex();
    zukanNote.querySelector(`[data-character="${entry.id}"]`).focus();
  });

  const page = document.createElement("article");
  page.className = "field-file";
  page.dataset.character = entry.id;
  if (!isZukanEntryUnlocked(entry, readLegacyFriendship().clears)) {
    page.classList.add("is-locked");
    page.innerHTML = `
      <div class="field-file-copy" role="region" aria-labelledby="field-file-title" tabindex="0">
        <header>
          <p class="field-file-kicker">調査ページ</p>
          <h2 id="field-file-title">未発見</h2>
        </header>
        <p class="field-file-notes">${entry.unlockHint}</p>
      </div>
      <div class="field-study">
        <div class="field-study-figure">
          <div class="field-full-art">
            <img src="${entry.lockedImage}" alt="" />
          </div>
        </div>
      </div>
    `;
  } else {
    const facts = [
      ["職業", entry.occupation, "field-fact-paired"],
      ["好きなもの", entry.likes, "field-fact-paired"],
      ["性格", entry.personality],
      [entry.id === "deepy" ? "発見日" : "発見場所", entry.found],
      ["紹介", entry.note],
      ["仕事道具", entry.tool],
      ["意外な一面", entry.surprise],
      ["メモ", entry.memo],
    ].filter(([, value]) => value);
    page.innerHTML = `
      <div class="field-file-copy" role="region" aria-labelledby="field-file-title" tabindex="0">
        <header class="field-file-header">
          <div class="field-photo">
            <div class="field-portrait">
              <img src="${entry.image}" alt="${entry.name}の上半身" />
            </div>
          </div>
          <div>
            <p class="field-file-kicker">調査ページ</p>
            <h2 id="field-file-title">${entry.name}</h2>
            ${entry.kana ? `<p class="field-reading">${entry.kana}</p>` : ""}
          </div>
        </header>
        <div class="field-file-notes">
          <dl class="field-facts">
            ${facts
              .map(
                ([label, value, className]) => `
              <div${className ? ` class="${className}"` : ""}>
                <dt>${label}</dt>
                <dd>${value}</dd>
              </div>
            `,
              )
              .join("")}
          </dl>
        </div>
      </div>
      <div class="field-study" data-character="${entry.id}">
        <figure class="field-study-figure">
          <div class="field-full-art">
            <img src="${entry.fullImage ?? entry.image}" alt="${entry.name}の全身" />
          </div>
          ${
            entry.signatureImage
              ? `
          <figcaption>
            <img class="field-signature" src="${entry.signatureImage}" alt="${entry.name}のサイン" />
          </figcaption>`
              : ""
          }
        </figure>
      </div>
    `;
  }

  zukanNote.append(back, page);
}

function isChippyStoryCleared() {
  if (currentUserData?.chippyCleared) return true;
  if (!progressCanBeSaved()) return false;
  try {
    return localStorage.getItem(storyClearStorageKey("chippyCleared")) === "1";
  } catch {
    return false;
  }
}

function updateHitopyPortrait() {
  const portrait = document.getElementById("hitopy-portrait");
  const card = portrait?.closest(".hitopy");
  if (!portrait || !card) return;
  const revealed = isChippyStoryCleared();
  portrait.classList.toggle("is-silhouette", !revealed);
  card.classList.toggle("is-revealed", revealed);
}

function shuffleChippyItems(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function resetChippyGame() {
  cancelChippyReveal();
  chippyGameStarted = false;
  chippyCleared = false;
  storyViewContent?.classList.remove("is-playing");
  if (chippyGame) {
    chippyGame.hidden = true;
    chippyGame.replaceChildren();
  }
  if (chippyFinish) chippyFinish.hidden = true;
  syncBgm();
}

function updateChippyPrev() {
  const inDialogue =
    !chippyGameStarted && !chippyShowingClear && storyThanks?.key !== "chippy";
  chippyStoryPrev.hidden = !inDialogue;
  chippyStoryPrev.disabled = chippyStoryIndex <= 0;
}

function setStoryDialogue(element, message) {
  if (!element) return;
  element.textContent = String(message)
    .replace(/。\s*/g, "。\n")
    .replace(/\n+$/, "");
}

function setDialogueCue(element, hint) {
  if (!element) return;
  const nav = hint === "click";
  element.classList.toggle("is-hint", !nav);
  element.textContent = nav ? "次へ" : hint || "";
}

const STORY_THANKS_LINES = {
  chippy: [
    "手伝ってくれてありがとう。これからもよろしくね。",
    "感謝の気持ちとして、これ受け取って。",
  ],
  simpy: [
    "手伝ってくれてありがとう。これからもよろしくね。",
    "感謝の気持ちとして、これ受け取って。",
  ],
  nasupy: [
    "手伝ってくれてありがとう。これからもよろしくね。",
    "感謝の気持ちとして、これ受け取って。",
  ],
  hitopy: [
    "手伝ってくれてありがとう。これからもよろしくね。",
    "感謝の気持ちとして、これ受け取って。",
  ],
};

let storyThanks = null;

function cancelStoryThanks() {
  storyThanks = null;
}

function beginStoryThanks(key, say, finish) {
  if (storyRewardClaimed(key) || storyRewardPending.has(key)) return false;
  storyThanks = { key, index: 0, say, finish };
  say(STORY_THANKS_LINES[key][0], true);
  return true;
}

function advanceStoryThanks() {
  if (!storyThanks) return false;
  const lines = STORY_THANKS_LINES[storyThanks.key];
  if (storyThanks.index < lines.length - 1) {
    storyThanks.index += 1;
    storyThanks.say(lines[storyThanks.index], false);
    return true;
  }
  const finish = storyThanks.finish;
  storyThanks = null;
  finish();
  return true;
}

function syncChippyScene() {
  const atSite =
    chippyShowingClear ||
    chippyGameStarted ||
    chippyStoryIndex >= CHIPPY_SCENE_LINE;
  storyViewContent?.classList.toggle("is-searching", atSite);
}

function renderChippyStory() {
  const isLast = chippyStoryIndex >= chippyStoryLines.length - 1;
  const showStart = isLast && !chippyGameStarted;
  syncChippyScene();
  setStoryDialogue(chippyDialogueText, chippyStoryLines[chippyStoryIndex]);
  chippyGameStart.hidden = !showStart;
  chippyDialogueNext.hidden = false;
  setDialogueCue(chippyDialogueNext, "click");
  chippyDialogueNext.classList.toggle("is-more", !isLast && !showStart);
  updateChippyPrev();
}

function showChippyFinish(message) {
  chippyFinishMessage.textContent = message;
  chippyDialogue.hidden = true;
  chippyFinish.hidden = false;
  chippyFinishHome.focus();
}

function sayChippy(message, hint) {
  setStoryDialogue(chippyDialogueText, message);
  chippyDialogueNext.hidden = false;
  setDialogueCue(chippyDialogueNext, hint);
  chippyDialogueNext.classList.remove("is-more");
  updateChippyPrev();
}

function sayChippyThanks(line, more) {
  chippyDialogue.hidden = false;
  chippyFinish.hidden = true;
  chippyClearPanel.hidden = true;
  chippyGame.hidden = true;
  chippyGameStart.hidden = true;
  storyViewContent.classList.remove("is-playing");
  sayChippy(line, "click");
  chippyDialogueNext.classList.toggle("is-more", more);
}

function finishChippyThanks(alreadyCleared) {
  chippyDialogue.hidden = true;
  if (presentStoryReward("chippy", () => switchUndergroundView("home"))) return;
  if (alreadyCleared) {
    showRepeatClearFinale("chippy");
    return;
  }
  showChippyFinish(
    alreadyCleared
      ? "ありがとう！　またクリスタルを見つけてくれたね。友情ポイントは、このまえ渡してあるよ。"
      : `ありがとう！　探してたクリスタルを見つけてくれて、ほんとうに助かったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`,
  );
}

function hideRepeatClearFinale() {
  document.querySelectorAll(".repeat-clear").forEach((panel) => {
    panel.hidden = true;
  });
}

function showRepeatClearFinale(storyId) {
  hideRepeatClearFinale();
  const panel = document.getElementById(`${storyId}-repeat-clear`);
  if (storyId === "chippy") {
    chippyDialogue.hidden = true;
    if (chippyFinish) chippyFinish.hidden = true;
    chippyShowingClear = true;
    chippyClearPanel.hidden = true;
    storyViewContent.classList.add("is-cleared");
    syncChippyScene();
    updateChippyPrev();
  } else if (storyId === "simpy") {
    if (simpyDialogue) simpyDialogue.hidden = true;
    if (simpyFinish) simpyFinish.hidden = true;
    if (melodyPlayEl) melodyPlayEl.hidden = true;
    simpyShowingClear = true;
    if (simpyClearPanel) simpyClearPanel.hidden = true;
    simpyStoryView?.classList.add("is-cleared");
    updateSimpyPrev();
  } else if (storyId === "nasupy") {
    if (nasupyDialogue) nasupyDialogue.hidden = true;
    if (nasupyFinish) nasupyFinish.hidden = true;
    if (nasupyGame) nasupyGame.hidden = true;
    nasupyShowingClear = true;
    if (nasupyClearPanel) nasupyClearPanel.hidden = true;
    nasupyStoryView?.classList.add("is-cleared");
  } else {
    if (hitopyDialogue) hitopyDialogue.hidden = true;
    if (hitopyFinish) hitopyFinish.hidden = true;
    if (hitopyGame) hitopyGame.hidden = true;
    hitopyShowingClear = true;
    if (hitopyClearPanel) hitopyClearPanel.hidden = true;
    hitopyStoryView?.classList.add("is-cleared", "is-built");
    syncHitopyScene();
  }
  if (!panel) return;
  panel.hidden = false;
  panel.querySelector(".repeat-clear-home")?.focus();
}

function showChippyClearScreen() {
  hideRepeatClearFinale();
  activeStoryId = "chippy";
  chippyShowingClear = true;
  resetChippyGame();
  syncChippyScene();
  updateChippyPrev();
  switchUndergroundView("story");
  if (
    beginStoryThanks("chippy", sayChippyThanks, () => {
      chippyDialogue.hidden = true;
      if (presentStoryReward("chippy", () => switchUndergroundView("home")))
        return;
      chippyClearPanel.hidden = false;
      storyViewContent.classList.add("is-cleared");
    })
  )
    return;
  chippyDialogue.hidden = true;
  chippyClearPanel.hidden = false;
  storyViewContent.classList.add("is-cleared");
  updateChippyPrev();
}

function startChippyStory() {
  hideRepeatClearFinale();
  if (storyThanks?.key === "chippy") cancelStoryThanks();
  activeStoryId = "chippy";
  chippyStoryIndex = 0;
  chippyShowingClear = false;
  chippyDialogue.hidden = false;
  chippyClearPanel.hidden = true;
  storyViewContent.classList.remove("is-cleared");
  resetChippyGame();
  renderChippyStory();
  switchUndergroundView("story");
}

function openChippyStory() {
  if (isChippyStoryCleared()) {
    showChippyClearScreen();
    return;
  }
  startChippyStory();
}

function advanceChippyStory() {
  if (storyThanks?.key === "chippy") {
    advanceStoryThanks();
    return;
  }
  if (chippyShowingClear || chippyGameStarted) return;
  if (chippyStoryIndex >= chippyStoryLines.length - 1) return;
  chippyStoryIndex += 1;
  renderChippyStory();
}

function rewindChippyStory() {
  if (storyThanks?.key === "chippy") return;
  if (chippyShowingClear || chippyGameStarted || chippyStoryIndex <= 0) return;
  chippyStoryIndex -= 1;
  renderChippyStory();
}

function cancelChippyReveal() {
  chippyRevealToken += 1;
}

function revealChippyCrystal(alreadyCleared) {
  chippyGame.hidden = true;
  storyViewContent.classList.remove("is-playing");
  syncBgm();
  if (
    beginStoryThanks("chippy", sayChippyThanks, () =>
      finishChippyThanks(alreadyCleared),
    )
  )
    return;
  if (alreadyCleared) {
    showRepeatClearFinale("chippy");
    return;
  }
  showChippyFinish(
    `ありがとう！　探してたクリスタルを見つけてくれて、ほんとうに助かったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`,
  );
}

function absorbChippyMound(mound) {
  if (mound.classList.contains("is-open")) return;
  mound.classList.add("is-open");
  mound.disabled = true;

  const item = mound.dataset.item;
  if (item === "crystal") {
    chippyCleared = true;
    mound.classList.add("is-clear");
    mound.setAttribute("aria-label", "クリスタル");
    chippyGame.querySelectorAll(".chippy-mound").forEach((button) => {
      button.disabled = true;
    });
    const alreadyCleared = isChippyStoryCleared();
    if (!alreadyCleared)
      awardStoryFriendship("chippyCleared", chippyFinishMessage);
    sayChippy("あった！　クリスタルだ！", "");
    chippyDialogueNext.hidden = true;
    const token = ++chippyRevealToken;
    let held = false;
    const holdCrystal = () => {
      if (held || token !== chippyRevealToken) return;
      held = true;
      window.setTimeout(() => {
        if (token !== chippyRevealToken) return;
        if (
          !storyViewContent ||
          storyViewContent.hidden ||
          activeStoryId !== "chippy"
        )
          return;
        revealChippyCrystal(alreadyCleared);
      }, 1600);
    };
    const soil = mound.querySelector(".chippy-mound-soil");
    soil?.addEventListener("transitionend", (event) => {
      if (event.target !== soil || event.propertyName !== "opacity") return;
      holdCrystal();
    });
    window.setTimeout(holdCrystal, 700);
    return;
  }

  mound.setAttribute("aria-label", item === "flower" ? "花" : "果実");
  if (!chippyCleared) {
    sayChippy("残念、これじゃないみたいだ。", "ほかの土も吸ってみよう");
  }
}

function startChippyGame() {
  chippyGameStarted = true;
  chippyCleared = false;
  chippyGameStart.hidden = true;
  storyViewContent.classList.add("is-playing");
  chippyGame.replaceChildren();

  shuffleChippyItems(["crystal", "flower", "fruit"]).forEach((item) => {
    const mound = document.createElement("button");
    mound.type = "button";
    mound.className = "chippy-mound";
    mound.dataset.item = item;
    mound.setAttribute("aria-label", "土のかたまり");

    const itemImage = document.createElement("img");
    itemImage.className = "chippy-mound-item";
    itemImage.src = chippyItemArt[item];
    itemImage.alt = "";

    const soilImage = document.createElement("img");
    soilImage.className = "chippy-mound-soil";
    soilImage.src = "./images/chippy-soil.webp";
    soilImage.alt = "";

    mound.append(itemImage, soilImage);
    mound.addEventListener("click", (event) => {
      event.stopPropagation();
      absorbChippyMound(mound);
    });
    chippyGame.append(mound);
  });

  chippyGame.hidden = false;
  syncBgm();
  sayChippy(
    "三つのうちのひとつに、クリスタルが埋まってる。土をクリックして吸ってみて！",
    "土を吸おう",
  );
}

document
  .querySelectorAll(".character-button[data-character='chippy']")
  .forEach((button) => {
    button.addEventListener("click", openChippyStory);
  });

initCharacterCarousel(document.querySelector(".character-carousel"));

const homeSpeechLines = [
  "気になる地底人を一人選んで\n暮らしを見てみよう！",
  "暮らしをのぞき終わると、\n友情ポイントがもらえるよ。",
  "まずは気になる子を選んでみてね！",
];
const homeSpeechLine = document.getElementById("home-speech-line");

function showHomeSpeechLine(index) {
  if (!homeSpeechLine) return;
  homeSpeechLine.textContent = homeSpeechLines[index];
  homeSpeechLine.classList.remove("is-shown");
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  void homeSpeechLine.offsetWidth;
  homeSpeechLine.classList.add("is-shown");
}

if (homeSpeechLine) {
  let homeSpeechIndex = 0;
  showHomeSpeechLine(homeSpeechIndex);
  window.setInterval(() => {
    homeSpeechIndex = (homeSpeechIndex + 1) % homeSpeechLines.length;
    showHomeSpeechLine(homeSpeechIndex);
  }, 4500);
}

storyViewContent?.addEventListener("click", (event) => {
  if (
    event.target.closest(
      "#chippy-story-back, #chippy-story-prev, #chippy-game-start, #chippy-replay, #chippy-finish-home, .chippy-mound, .chippy-clear-panel, .chippy-finish",
    )
  ) {
    return;
  }
  advanceChippyStory();
});

chippyStoryBack?.addEventListener("click", () => {
  switchUndergroundView("home");
});

chippyStoryPrev?.addEventListener("click", (event) => {
  event.stopPropagation();
  rewindChippyStory();
});

chippyReplay?.addEventListener("click", (event) => {
  event.stopPropagation();
  startChippyStory();
});

chippyFinishHome?.addEventListener("click", (event) => {
  event.stopPropagation();
  switchUndergroundView("home");
});

document.querySelectorAll(".repeat-clear-home").forEach((button) => {
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    switchUndergroundView("home");
  });
});

chippyGameStart?.addEventListener("click", (event) => {
  event.stopPropagation();
  startChippyGame();
});

document.addEventListener("keydown", (event) => {
  if (!storyViewContent || storyViewContent.hidden) return;
  if (isStoryItemRewardOpen()) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  if (event.target.closest?.(".responsive-menu, .modal")) return;
  if (
    event.target.closest?.(
      "#chippy-story-back, #chippy-story-prev, #chippy-game-start, #chippy-replay, #chippy-finish-home, .chippy-mound",
    )
  )
    return;
  event.preventDefault();
  if (!chippyFinish.hidden) {
    switchUndergroundView("home");
    return;
  }
  if (!chippyGameStart.hidden) {
    startChippyGame();
    return;
  }
  advanceChippyStory();
});

const simpyStoryLines = [
  "わたしはSIMPY。",
  "職業は音の採集家。地底に響く音を、拾って集めてるの。",
  "鈴の音、古い楽器、だれかの歌声。にぎやかな音だけじゃなく、とても静かな音も集めてる。",
  "夜になると、集めた音をひとりで歌い返すの。今日は、あなたにも音の集め方を知って欲しくて。",
  "3つの小節を、最初に正しい順番で鳴らすね。よく聴いて。",
  "そのあと小節がばらばらになるよ。クリックすると、その音だけもう一度鳴る。",
  "聴いた順番どおりに並べられたら、綺麗なリズムを収集できる。準備はいいかな。",
];

const MELODY_THEMES = [
  {
    id: "flower",
    title: "花の音色",
    wave: "triangle",
    gain: 0.08,
    noteDur: 0.22,
    gap: 0.05,
    measures: [
      { file: "sheet-music-flower01.webp", notes: [523.25, 659.25, 783.99] },
      { file: "sheet-music-flower02.webp", notes: [880, 698.46, 523.25] },
      { file: "sheet-music-flower03.webp", notes: [587.33, 783.99, 659.25] },
    ],
  },
  {
    id: "fruit",
    title: "果実の音色",
    wave: "square",
    gain: 0.04,
    noteDur: 0.12,
    gap: 0.07,
    measures: [
      { file: "sheet-music-fruit01.webp", notes: [392, 493.88, 587.33] },
      { file: "sheet-music-fruit02.webp", notes: [587.33, 587.33, 349.23] },
      { file: "sheet-music-fruit03.webp", notes: [440, 554.37, 659.25] },
    ],
  },
  {
    id: "jemstone",
    title: "宝石の音色",
    wave: "sine",
    gain: 0.06,
    noteDur: 0.26,
    gap: 0.04,
    measures: [
      {
        file: "sheet-music-jemstone01.webp",
        notes: [1318.51, 1567.98, 1975.53],
      },
      {
        file: "sheet-music-jemstone02.webp",
        notes: [987.77, 1174.66, 1479.98],
      },
      {
        file: "sheet-music-jemstone03.webp",
        notes: [1567.98, 1174.66, 987.77],
      },
    ],
  },
  {
    id: "water",
    title: "水の音色",
    wave: "sine",
    gain: 0.08,
    noteDur: 0.34,
    gap: 0.06,
    measures: [
      { file: "sheet-music-water01.webp", notes: [261.63, 392, 523.25] },
      { file: "sheet-music-water02.webp", notes: [220, 329.63, 440] },
      { file: "sheet-music-water03.webp", notes: [349.23, 440, 523.25] },
    ],
  },
];

const MELODY_SCORE_MAX = 6000;
const MELODY_ORB = {
  white: "./音楽ゲーム素材/Ellipsewhite.webp",
  pink: "./音楽ゲーム素材/pink.webp",
  speaker: "./音楽ゲーム素材/speaker.webp",
  ear: "./音楽ゲーム素材/mimiicon.webp",
};

const simpyDialogueText = document.getElementById("simpy-dialogue-text");
const simpyDialogueNext = document.getElementById("simpy-dialogue-next");
const simpyDialogue = document.getElementById("simpy-dialogue");
const simpyStoryBack = document.getElementById("simpy-story-back");
const simpyStoryPrev = document.getElementById("simpy-story-prev");
const simpyGameStart = document.getElementById("simpy-game-start");
const simpyClearPanel = document.getElementById("simpy-clear-panel");
const simpyReplay = document.getElementById("simpy-replay");
const simpyFinish = document.getElementById("simpy-finish");
const simpyFinishMessage = document.getElementById("simpy-finish-message");
const simpyFinishHome = document.getElementById("simpy-finish-home");
const melodyPlayEl = document.getElementById("melody-play");
const melodyStatusEl = document.getElementById("melody-status");
const melodyRoundEl = document.getElementById("melody-round");
const melodyStaffEl = document.getElementById("melody-staff");
const melodyListenEl = document.getElementById("melody-listen");
const melodySubmitEl = document.getElementById("melody-submit");
const melodyScoreEl = document.getElementById("rhythm-score");
const melodyBestEl = document.getElementById("rhythm-best");
const melodySaveNote = document.getElementById("rhythm-save-note");
const melodyRankingEl = document.getElementById("rhythm-ranking");
let rhythmIntroEl = document.getElementById("rhythm-intro");
let rhythmPlayEl = document.getElementById("rhythm-play");
let rhythmDoneEl = document.getElementById("rhythm-done");
let rhythmDoneText = document.getElementById("rhythm-done-text");
let rhythmLaneEl = document.getElementById("rhythm-lane");
let rhythmHitZoneEl = document.getElementById("rhythm-hit-zone");
let rhythmComboEl = document.getElementById("rhythm-combo");
let rhythmProgressEl = document.getElementById("rhythm-progress");
let rhythmPointsEl = document.getElementById("rhythm-points");
let rhythmJudgeEl = document.getElementById("rhythm-judge");
let rhythmGoodSpawn = 0;

const rhythmBuildStage = {
  theme: "build",
  intro: null,
  play: document.getElementById("hitopy-rhythm-play"),
  done: document.getElementById("hitopy-rhythm-done"),
  doneText: document.getElementById("hitopy-rhythm-done-text"),
  lane: document.getElementById("hitopy-rhythm-lane"),
  hitZone: document.getElementById("hitopy-rhythm-hit-zone"),
  combo: document.getElementById("hitopy-rhythm-combo"),
  progress: document.getElementById("hitopy-rhythm-progress"),
  points: document.getElementById("hitopy-rhythm-points"),
  judge: document.getElementById("hitopy-rhythm-judge"),
};

function bindRhythmStage(stage) {
  rhythmTheme = stage.theme;
  rhythmIntroEl = stage.intro;
  rhythmPlayEl = stage.play;
  rhythmDoneEl = stage.done;
  rhythmDoneText = stage.doneText;
  rhythmLaneEl = stage.lane;
  rhythmHitZoneEl = stage.hitZone;
  rhythmComboEl = stage.combo;
  rhythmProgressEl = stage.progress;
  rhythmPointsEl = stage.points;
  rhythmJudgeEl = stage.judge;
}

let simpyStoryIndex = 0;
let simpyShowingClear = false;
let simpyMelodyPlaying = false;
let simpyAudio = null;
let melodyVoices = [];
let melodyToken = 0;
let melodyWaiters = [];
let melodyPhase = "idle";
let melodyQueue = [];
let melodyRound = 0;
let simpyDemoRound = false;
let melodyTarget = [];
let melodyOrder = [];
let melodyRevealed = false;
let melodyPlaying = false;
let melodyAwaitingNext = false;
let melodyReplays = 0;
let melodyWrongs = 0;
let roundStartedAt = 0;
let melodySessionScore = 0;
let melodyCloudBest = 0;
let melodyRanking = [];
let melodyRankError = "";
let suppressMelodyClick = false;

function melodyBestStorageKey() {
  return `deepys-melody-best:${currentUserId || "local"}`;
}

function readMelodyLocalBest() {
  if (!currentUserId) return 0;
  try {
    const value = Number(localStorage.getItem(melodyBestStorageKey()));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function storedMelodyBest() {
  return Math.max(melodyCloudBest, readMelodyLocalBest());
}

function isSimpyStoryCleared() {
  if (currentUserData?.simpyCleared) return true;
  if (!progressCanBeSaved()) return false;
  try {
    return localStorage.getItem(storyClearStorageKey("simpyCleared")) === "1";
  } catch {
    return false;
  }
}

function updateSimpyPrev() {
  if (!simpyStoryPrev) return;
  simpyStoryPrev.hidden =
    simpyShowingClear || simpyMelodyPlaying || storyThanks?.key === "simpy";
  simpyStoryPrev.disabled = simpyStoryIndex <= 0;
}

function resetStoryMelodyPanel() {
  silenceMelody();
  simpyMelodyPlaying = false;
  melodyPhase = "idle";
  melodyTarget = [];
  if (melodyPlayEl) melodyPlayEl.hidden = true;
  if (simpyFinish) simpyFinish.hidden = true;
  simpyStoryView?.classList.remove("is-playing");
  syncBgm();
}

function renderSimpyStory() {
  const isLast = simpyStoryIndex >= simpyStoryLines.length - 1;
  const showStart = isLast && !simpyMelodyPlaying;
  setStoryDialogue(simpyDialogueText, simpyStoryLines[simpyStoryIndex]);
  simpyGameStart.hidden = !showStart;
  simpyDialogueNext.hidden = false;
  setDialogueCue(simpyDialogueNext, "click");
  simpyDialogueNext.classList.toggle("is-more", !isLast && !showStart);
  updateSimpyPrev();
}

function startSimpyStory() {
  hideRepeatClearFinale();
  if (storyThanks?.key === "simpy") cancelStoryThanks();
  activeStoryId = "simpy";
  simpyStoryIndex = 0;
  simpyShowingClear = false;
  resetStoryMelodyPanel();
  if (simpyDialogue) simpyDialogue.hidden = false;
  if (simpyClearPanel) simpyClearPanel.hidden = true;
  simpyStoryView?.classList.remove("is-cleared");
  renderSimpyStory();
  switchUndergroundView("story");
}

function saySimpyThanks(line, more) {
  if (simpyDialogue) simpyDialogue.hidden = false;
  if (simpyFinish) simpyFinish.hidden = true;
  if (simpyClearPanel) simpyClearPanel.hidden = true;
  if (melodyPlayEl) melodyPlayEl.hidden = true;
  if (simpyGameStart) simpyGameStart.hidden = true;
  simpyStoryView?.classList.remove("is-playing");
  setStoryDialogue(simpyDialogueText, line);
  if (simpyDialogueNext) {
    simpyDialogueNext.hidden = false;
    setDialogueCue(simpyDialogueNext, "click");
    simpyDialogueNext.classList.toggle("is-more", more);
  }
  updateSimpyPrev();
}

function finishSimpyThanks(alreadyCleared) {
  if (simpyDialogue) simpyDialogue.hidden = true;
  if (presentStoryReward("simpy", () => switchUndergroundView("home"))) return;
  if (alreadyCleared) {
    showRepeatClearFinale("simpy");
    return;
  }
  if (simpyFinishMessage) {
    simpyFinishMessage.textContent = `一曲になったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (simpyFinish) simpyFinish.hidden = false;
  simpyFinishHome?.focus();
}

function showSimpyClearScreen() {
  hideRepeatClearFinale();
  activeStoryId = "simpy";
  simpyShowingClear = true;
  resetStoryMelodyPanel();
  updateSimpyPrev();
  switchUndergroundView("story");
  if (
    beginStoryThanks("simpy", saySimpyThanks, () => {
      if (simpyDialogue) simpyDialogue.hidden = true;
      if (presentStoryReward("simpy", () => switchUndergroundView("home")))
        return;
      if (simpyClearPanel) simpyClearPanel.hidden = false;
      simpyStoryView?.classList.add("is-cleared");
    })
  )
    return;
  if (simpyDialogue) simpyDialogue.hidden = true;
  if (simpyClearPanel) simpyClearPanel.hidden = false;
  simpyStoryView?.classList.add("is-cleared");
  updateSimpyPrev();
}

function openSimpyStory() {
  if (location.hash !== "#demo" && isSimpyStoryCleared()) {
    showSimpyClearScreen();
    return;
  }
  startSimpyStory();
}

function advanceSimpyStory() {
  if (storyThanks?.key === "simpy") {
    advanceStoryThanks();
    return;
  }
  if (simpyShowingClear || simpyMelodyPlaying) return;
  if (simpyFinish && !simpyFinish.hidden) return;
  if (simpyStoryIndex >= simpyStoryLines.length - 1) return;
  simpyStoryIndex += 1;
  renderSimpyStory();
}

function rewindSimpyStory() {
  if (storyThanks?.key === "simpy") return;
  if (simpyShowingClear || simpyMelodyPlaying) return;
  if (simpyStoryIndex <= 0) return;
  simpyStoryIndex -= 1;
  renderSimpyStory();
}

function simpyAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!simpyAudio) simpyAudio = new AudioCtx();
  if (simpyAudio.state === "suspended") simpyAudio.resume();
  return simpyAudio;
}

function simpyTone(freq, when, duration, gainValue, type) {
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, when);
  gain.gain.setValueAtTime(gainValue, when);
  gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(when);
  osc.stop(when + duration + 0.03);
  melodyVoices.push({ osc, gain });
}

function stopMelodyVoices() {
  const now = simpyAudio ? simpyAudio.currentTime : 0;
  melodyVoices.forEach(({ osc, gain }) => {
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      osc.stop(now + 0.03);
    } catch {
      // 鳴り終わった音はそのまま
    }
  });
  melodyVoices = [];
}

function silenceMelody() {
  melodyToken += 1;
  melodyWaiters.forEach(({ timer, resolve }) => {
    clearTimeout(timer);
    resolve(false);
  });
  melodyWaiters = [];
  stopMelodyVoices();
  melodyPlaying = false;
  markPlaying("");
}

function stopMelodyPlayback() {
  const wasPlaying = melodyPlaying;
  silenceMelody();
  if (
    wasPlaying &&
    melodyStatusEl &&
    melodyPhase !== "idle" &&
    melodyPhase !== "done"
  ) {
    melodyStatusEl.textContent = melodyRevealed
      ? "音を止めたよ。もう一度聴けるよ。"
      : "音を止めたよ。はじめの音を聴くを押してね。";
  }
  updateMelodyControls();
}

function waitMelody(ms, token) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      melodyWaiters = melodyWaiters.filter((item) => item.timer !== timer);
      resolve(token === melodyToken);
    }, ms);
    melodyWaiters.push({ timer, resolve, token });
  });
}

function shuffle(list) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function buildMeasures(theme) {
  return theme.measures.map((measure, index) => ({
    id: `${theme.id}-${index + 1}`,
    image: `./images/melody/${measure.file}`,
    notes: measure.notes,
    wave: theme.wave,
    gain: theme.gain,
    noteDur: theme.noteDur,
    gap: theme.gap,
    title: theme.title,
  }));
}

function shuffledDifferent(list) {
  let next = shuffle(list);
  let guard = 0;
  while (next.every((item, index) => item.id === list[index].id) && guard < 6) {
    next = shuffle(list);
    guard += 1;
  }
  if (
    next.every((item, index) => item.id === list[index].id) &&
    list.length > 1
  ) {
    next = [list[1], list[0], ...list.slice(2)];
  }
  return next;
}

function scheduleMeasure(measure, when) {
  let cursor = when;
  measure.notes.forEach((freq) => {
    simpyTone(freq, cursor, measure.noteDur, measure.gain, measure.wave);
    cursor += measure.noteDur + measure.gap;
  });
  return cursor;
}

function melodyNumber(index) {
  return String(index + 1).padStart(2, "0");
}

function setMelodyInstruction(mode) {
  const hint = melodyPlayEl?.querySelector(".melody-hint");
  if (!hint) return;
  hint.textContent =
    mode === "listen"
      ? "耳のマークをタップすると、その順番の音が鳴るよ。"
      : "小節を聴いて、最初の並びと同じになるようにスライドして入れ替えてね。";
}

function melodyOrbBackgrounds() {
  const white = document.createElement("img");
  white.className = "melody-orb-bg is-white";
  white.alt = "";
  white.draggable = false;
  white.src = MELODY_ORB.white;
  const pink = document.createElement("img");
  pink.className = "melody-orb-bg is-pink";
  pink.alt = "";
  pink.draggable = false;
  pink.src = MELODY_ORB.pink;
  return [white, pink];
}

function placeMelodyGhost(ghost, event) {
  const view = window.visualViewport;
  ghost.style.left = `${event.clientX + (view?.offsetLeft || 0)}px`;
  ghost.style.top = `${event.clientY + (view?.offsetTop || 0)}px`;
}

function melodyDropTarget(x, y, ignore) {
  if (!melodyStaffEl) return "";
  const cards = [...melodyStaffEl.querySelectorAll(".melody-card")].filter(
    (slot) =>
      slot !== ignore &&
      !slot.classList.contains("melody-drag-ghost") &&
      slot.dataset.id,
  );
  let best = "";
  let bestDist = Infinity;
  cards.forEach((slot) => {
    const rect = slot.getBoundingClientRect();
    const pad = 28;
    const inside =
      x >= rect.left - pad &&
      x <= rect.right + pad &&
      y >= rect.top - pad &&
      y <= rect.bottom + pad;
    if (!inside) return;
    const dist = Math.hypot(
      x - (rect.left + rect.width / 2),
      y - (rect.top + rect.height / 2),
    );
    if (dist < bestDist) {
      bestDist = dist;
      best = slot.dataset.id;
    }
  });
  return best;
}

function paintMelodyTargets(activeId) {
  if (!melodyStaffEl) return;
  melodyStaffEl.querySelectorAll(".melody-card").forEach((card) => {
    if (card.classList.contains("melody-drag-ghost")) return;
    card.classList.toggle(
      "is-over",
      Boolean(activeId) && card.dataset.id === activeId,
    );
  });
}

function bindMelodyDrag(card, measure) {
  card.addEventListener("contextmenu", (event) => event.preventDefault());
  card.addEventListener("pointerdown", (event) => {
    if (
      !event.isPrimary ||
      event.button !== 0 ||
      melodyAwaitingNext ||
      melodyPhase !== "sort"
    )
      return;
    if (event.target.closest("button")) return;
    const pointerId = event.pointerId;
    const originX = event.clientX;
    const originY = event.clientY;
    let lastX = originX;
    let lastY = originY;
    let dragging = false;
    let ghost = null;
    let finished = false;

    const blockTouch = (ev) => {
      if (dragging) ev.preventDefault();
    };
    const stop = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", finish);
      document.removeEventListener("pointercancel", finish);
      document.removeEventListener("touchmove", blockTouch);
      if (card.hasPointerCapture?.(pointerId))
        card.releasePointerCapture(pointerId);
    };
    const move = (ev) => {
      if (finished || ev.pointerId !== pointerId) return;
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (
        !dragging &&
        Math.hypot(ev.clientX - originX, ev.clientY - originY) < 12
      )
        return;
      if (!dragging) {
        dragging = true;
        try {
          card.setPointerCapture(pointerId);
        } catch {
          /* 枠の外でも document で受け取る */
        }
        card.classList.add("is-dragging");
        const orb = card.querySelector(".melody-orb");
        ghost = orb.cloneNode(true);
        ghost.querySelector(".melody-speaker")?.remove();
        ghost.classList.add("melody-drag-ghost");
        ghost.style.pointerEvents = "none";
        ghost.style.width = `${orb.offsetWidth}px`;
        document.body.append(ghost);
      }
      if (ghost) placeMelodyGhost(ghost, ev);
      paintMelodyTargets(melodyDropTarget(ev.clientX, ev.clientY, card));
    };
    const finish = (ev) => {
      if (finished || ev.pointerId !== pointerId) return;
      finished = true;
      stop();
      ghost?.remove();
      ghost = null;
      const dropId = dragging ? melodyDropTarget(lastX, lastY, card) : "";
      paintMelodyTargets("");
      card.classList.remove("is-dragging");
      if (!dragging) return;
      suppressMelodyClick = true;
      if (!dropId) return;
      const toIndex = melodyOrder.findIndex((item) => item.id === dropId);
      moveMeasureTo(measure.id, toIndex);
    };

    document.addEventListener("pointermove", move, { passive: false });
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", finish);
    document.addEventListener("touchmove", blockTouch, { passive: false });
  });
}

function renderListenOrbs(activeIndex) {
  if (!melodyStaffEl) return;
  melodyStaffEl.classList.add("is-listen");
  melodyStaffEl.classList.remove("is-sort");
  melodyStaffEl.replaceChildren();
  melodyTarget.forEach((measure, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "melody-card is-listen";
    card.dataset.slot = String(index);
    card.dataset.id = measure.id;
    card.setAttribute("aria-label", `${index + 1}番目の音を聴く`);
    if (index === activeIndex) card.classList.add("is-playing");

    const number = document.createElement("span");
    number.className = "melody-slot-no";
    number.textContent = melodyNumber(index);

    const orb = document.createElement("span");
    orb.className = "melody-orb";
    orb.append(...melodyOrbBackgrounds());
    const ear = document.createElement("img");
    ear.className = "melody-ear";
    ear.alt = "";
    ear.draggable = false;
    ear.src = MELODY_ORB.ear;
    orb.append(ear);
    card.append(number, orb);
    card.addEventListener("click", () => previewMeasure(measure));
    melodyStaffEl.append(card);
  });
}

function paintListenActive(index) {
  if (!melodyStaffEl?.classList.contains("is-listen")) {
    renderListenOrbs(index);
    return;
  }
  melodyStaffEl.querySelectorAll(".melody-card").forEach((card) => {
    card.classList.toggle("is-playing", Number(card.dataset.slot) === index);
  });
}

function markPlaying(id) {
  if (!melodyStaffEl) return;
  melodyStaffEl.querySelectorAll(".melody-card").forEach((card) => {
    card.classList.toggle("is-playing", Boolean(id) && card.dataset.id === id);
  });
}

function renderMelodyCards() {
  if (!melodyStaffEl) return;
  melodyStaffEl.classList.add("is-sort");
  melodyStaffEl.classList.remove("is-listen");
  melodyStaffEl.replaceChildren();
  melodyOrder.forEach((measure, index) => {
    const card = document.createElement("article");
    card.className = "melody-card";
    card.draggable = false;
    card.dataset.id = measure.id;
    card.dataset.slot = String(index);

    const slot = document.createElement("p");
    slot.className = "melody-slot-no";
    slot.textContent = melodyNumber(index);

    const orb = document.createElement("div");
    orb.className = "melody-orb";
    orb.append(...melodyOrbBackgrounds());

    const image = document.createElement("img");
    image.className = "melody-sheet";
    image.src = measure.image;
    image.alt = "";
    image.draggable = false;

    const play = document.createElement("button");
    play.type = "button";
    play.className = "melody-speaker";
    play.dataset.play = measure.id;
    play.setAttribute("aria-label", `${index + 1}番目の小節を聴く`);
    const speaker = document.createElement("img");
    speaker.src = MELODY_ORB.speaker;
    speaker.alt = "";
    speaker.draggable = false;
    play.append(speaker);

    orb.append(image, play);
    card.append(slot, orb);

    play.addEventListener("pointerdown", (event) => event.stopPropagation());
    play.addEventListener("click", (event) => {
      event.stopPropagation();
      previewMeasure(measure);
    });
    card.addEventListener("click", () => {
      if (suppressMelodyClick) {
        suppressMelodyClick = false;
        return;
      }
      previewMeasure(measure);
    });
    bindMelodyDrag(card, measure);
    melodyStaffEl.append(card);
  });
}

function moveMeasureTo(id, toIndex) {
  if (melodyAwaitingNext || melodyPhase !== "sort") return;
  const fromIndex = melodyOrder.findIndex((item) => item.id === id);
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    toIndex >= melodyOrder.length ||
    fromIndex === toIndex
  ) {
    return;
  }
  const next = [...melodyOrder];
  const [item] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, item);
  melodyOrder = next;
  renderMelodyCards();
}

function updateMelodyControls() {
  if (!melodyListenEl || !melodySubmitEl) return;
  const sorting = melodyPhase === "sort" && melodyRevealed;
  const reviewing = melodyPhase === "listen" && melodyRevealed;
  melodyListenEl.disabled = melodyPlaying || melodyPhase === "done";
  melodyListenEl.textContent = reviewing
    ? "並べ替えに戻る"
    : melodyRevealed
      ? "もう一度聴く"
      : "はじめの音を聴く";
  melodySubmitEl.disabled = !sorting || melodyPlaying;
  melodyPlayEl?.classList.toggle("is-listen", melodyPhase === "listen");
  melodyPlayEl?.classList.toggle("is-sort", melodyPhase === "sort");
}

function renderMelodyScore() {
  if (melodyScoreEl) melodyScoreEl.textContent = String(melodySessionScore);
  if (melodyBestEl) {
    const best = storedMelodyBest();
    melodyBestEl.textContent = best > 0 ? String(best) : "—";
  }
}

async function playTargetSequence({ replay = false, stay = false } = {}) {
  silenceMelody();
  const token = melodyToken;
  melodyPlaying = true;
  melodyPhase = "listen";
  renderListenOrbs(-1);
  setMelodyInstruction("listen");
  updateMelodyControls();
  const ctx = simpyAudioContext();
  if (ctx?.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      // 再生できないときは、聴くボタンからもう一度試せる
    }
  }
  if (token !== melodyToken) return;
  if (!ctx) {
    melodyPlaying = false;
    if (melodyStatusEl)
      melodyStatusEl.textContent = "このブラウザでは音を鳴らせないよ。";
    updateMelodyControls();
    return;
  }

  if (melodyStatusEl) melodyStatusEl.textContent = "聴いてね。";
  const start = Math.max(ctx.currentTime, bgmSilentAt) + 0.08;
  let cursor = start;
  const marks = melodyTarget.map((measure, index) => {
    const at = cursor;
    cursor = scheduleMeasure(measure, at);
    cursor += 0.42;
    return { index, at };
  });
  marks.forEach((mark) => {
    const timer = setTimeout(
      () => {
        if (token !== melodyToken) return;
        if (melodyStatusEl)
          melodyStatusEl.textContent = `聴いてね。${mark.index + 1}番`;
        paintListenActive(mark.index);
      },
      Math.max(0, (mark.at - ctx.currentTime) * 1000),
    );
    melodyWaiters.push({
      timer,
      resolve: () => {},
      token,
    });
  });

  const alive = await waitMelody(
    Math.max(300, (cursor - ctx.currentTime) * 1000),
    token,
  );
  if (!alive || token !== melodyToken) return;
  melodyPlaying = false;
  paintListenActive(-1);
  const first = !melodyRevealed;
  if (replay && melodyRevealed) melodyReplays += 1;
  if (first) {
    melodyRevealed = true;
    melodyOrder = simpyDemoRound
      ? [melodyTarget[1], melodyTarget[0], ...melodyTarget.slice(2)]
      : shuffledDifferent(melodyTarget);
    roundStartedAt = Date.now();
  }
  if (melodyStatusEl) melodyStatusEl.textContent = "";
  if (first && !stay) {
    melodyPhase = "sort";
    setMelodyInstruction("sort");
    renderMelodyCards();
  } else {
    melodyPhase = "listen";
    setMelodyInstruction("listen");
  }
  updateMelodyControls();
  renderMelodyScore();
}

function previewMeasure(measure) {
  if (
    !measure ||
    melodyPlaying ||
    (melodyPhase !== "sort" && melodyPhase !== "listen")
  )
    return;
  silenceMelody();
  const token = melodyToken;
  const ctx = simpyAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") ctx.resume();
  melodyPlaying = true;
  markPlaying(measure.id);
  updateMelodyControls();
  const end = scheduleMeasure(measure, ctx.currentTime + 0.04);
  waitMelody(Math.max(180, (end - ctx.currentTime) * 1000), token).then(
    (alive) => {
      if (!alive) return;
      melodyPlaying = false;
      markPlaying("");
      updateMelodyControls();
    },
  );
}

function beginRound(demo = false) {
  // Keep the same rules through playback and completion even if the hash changes.
  simpyDemoRound = demo;
  const theme = melodyQueue[melodyRound];
  const measures = buildMeasures(theme);
  melodyTarget = demo ? measures : shuffle(measures);
  melodyOrder = [];
  melodyRevealed = false;
  melodyAwaitingNext = false;
  melodyReplays = 0;
  melodyWrongs = 0;
  roundStartedAt = 0;
  if (melodyRoundEl) melodyRoundEl.textContent = theme.title;
  playTargetSequence({ replay: false });
}

function startMelodySession() {
  melodyQueue = shuffle(MELODY_THEMES);
  melodyRound = 0;
  melodySessionScore = 0;
  melodyPhase = "listen";
  if (melodyIntroEl) melodyIntroEl.hidden = true;
  if (melodyDoneEl) melodyDoneEl.hidden = true;
  if (melodyPlayEl) melodyPlayEl.hidden = false;
  if (melodySaveNote) melodySaveNote.textContent = "";
  renderMelodyScore();
  beginRound();
}

function scoreCurrentRound() {
  const elapsed = roundStartedAt ? (Date.now() - roundStartedAt) / 1000 : 60;
  const timeBonus = Math.max(0, 480 - Math.floor(elapsed * 8));
  return Math.max(
    120,
    1000 + timeBonus - melodyReplays * 70 - melodyWrongs * 160,
  );
}

function submitMelodyOrder() {
  if (
    melodyPhase !== "sort" ||
    !melodyRevealed ||
    melodyPlaying ||
    melodyAwaitingNext
  )
    return;
  const correct = melodyOrder.every(
    (item, index) => item.id === melodyTarget[index].id,
  );
  if (!correct) {
    melodyWrongs += 1;
    melodyStaffEl?.classList.remove("is-wrong");
    void melodyStaffEl?.offsetWidth;
    melodyStaffEl?.classList.add("is-wrong");
    if (melodyStatusEl) {
      melodyStatusEl.textContent =
        "まだ順番が違うよ。もう一度、音を聴きくらべてみて。";
    }
    return;
  }

  completeStoryMelody();
}

function startStoryMelodyGame() {
  simpyAudioContext();
  simpyMelodyPlaying = true;
  if (simpyDialogue) simpyDialogue.hidden = true;
  if (simpyFinish) simpyFinish.hidden = true;
  if (simpyClearPanel) simpyClearPanel.hidden = true;
  simpyStoryView?.classList.add("is-playing");
  simpyStoryView?.classList.remove("is-cleared");
  const demo = location.hash === "#demo";
  melodyQueue = [
    demo
      ? MELODY_THEMES.find((theme) => theme.id === "flower")
      : MELODY_THEMES[Math.floor(Math.random() * MELODY_THEMES.length)],
  ];
  melodyRound = 0;
  if (melodyPlayEl) melodyPlayEl.hidden = false;
  updateSimpyPrev();
  syncBgm();
  beginRound(demo);
}

function completeStoryMelody() {
  const already = isSimpyStoryCleared();
  if (!simpyDemoRound && !already) {
    awardStoryFriendship("simpyCleared", simpyFinishMessage, (points) => {
      if (simpyFinishMessage && !simpyFinish?.hidden) {
        simpyFinishMessage.textContent = `一曲になったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。ホームの右上は、いま${points}%だよ。`;
      }
    });
  }
  silenceMelody();
  simpyMelodyPlaying = false;
  melodyPhase = "done";
  syncBgm();
  if (melodyPlayEl) melodyPlayEl.hidden = true;
  simpyStoryView?.classList.remove("is-playing");
  if (
    !simpyDemoRound &&
    beginStoryThanks("simpy", saySimpyThanks, () => finishSimpyThanks(already))
  )
    return;
  if (already) {
    showRepeatClearFinale("simpy");
    return;
  }
  if (simpyDialogue) simpyDialogue.hidden = true;
  if (simpyFinishMessage) {
    simpyFinishMessage.textContent = simpyDemoRound
      ? "一曲になったよ。手伝ってくれてありがとう！"
      : already
        ? "また、聴いた順番に並べられたね。"
        : `一曲になったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (simpyFinish) simpyFinish.hidden = false;
  simpyFinishHome?.focus();
}

function advanceMelodyRound() {
  if (!melodyAwaitingNext) return;
  if (melodyRound >= melodyQueue.length - 1) {
    finishMelodySession();
    return;
  }
  melodyRound += 1;
  beginRound();
}

function finishMelodySession() {
  silenceMelody();
  const previous = storedMelodyBest();
  const score = melodySessionScore;
  melodyPhase = "done";
  if (melodyPlayEl) melodyPlayEl.hidden = true;
  if (melodyDoneEl) melodyDoneEl.hidden = false;
  if (melodyDoneText) {
    melodyDoneText.textContent =
      score > previous
        ? `4曲で ${score}点。自己ベストだよ。`
        : `4曲で ${score}点。自己ベストは ${previous}点。`;
  }
  saveMelodyBest(score);
}

async function loadOwnMelodyBest() {
  renderMelodyScore();
  if (!currentUserId || !auth.currentUser) return;
  try {
    const snap = await getDoc(doc(db, "users", currentUserId));
    if (snap.exists()) {
      const remote = Number(snap.data().rhythmBest) || 0;
      melodyCloudBest = Math.max(melodyCloudBest, remote);
    }
  } catch (error) {
    console.warn("自己ベストの取得に失敗:", error);
  }
  renderMelodyScore();
}

async function saveMelodyBest(score) {
  const safeScore = Math.max(0, Math.min(MELODY_SCORE_MAX, Math.round(score)));
  const previous = storedMelodyBest();
  const best = Math.max(previous, safeScore);
  if (currentUserId) {
    try {
      localStorage.setItem(melodyBestStorageKey(), String(best));
    } catch {
      // 端末に残せなくても、画面の点数は見える
    }
  }
  renderMelodyScore();
  if (!currentUserId || !auth.currentUser) {
    if (melodySaveNote)
      melodySaveNote.textContent = "ログインすると、みんなの記録に残るよ。";
    return;
  }
  if (safeScore < previous) {
    if (melodySaveNote)
      melodySaveNote.textContent = `自己ベストは${previous}点のまま。`;
    return;
  }
  try {
    await setDoc(
      doc(db, "users", currentUserId),
      {
        nickname: currentUserData.nickname || "ゲスト",
        rhythmBest: best,
      },
      { merge: true },
    );
    melodyCloudBest = best;
    currentUserData.rhythmBest = best;
    if (melodySaveNote) melodySaveNote.textContent = "みんなの記録に残したよ。";
    renderMelodyScore();
    publishRhythmRanking();
  } catch (error) {
    console.error("ミニゲーム記録の保存エラー:", error);
    if (melodySaveNote) {
      melodySaveNote.textContent =
        "記録をサーバーに残せず、この端末にだけ覚えたよ。";
    }
  }
}

async function touchMelodyProfile() {
  if (!currentUserId || !auth.currentUser || !storedMelodyBest()) return;
  try {
    await setDoc(
      doc(db, "users", currentUserId),
      {
        nickname: currentUserData.nickname || "ゲスト",
        rhythmBest: storedMelodyBest(),
      },
      { merge: true },
    );
    publishRhythmRanking();
  } catch (error) {
    console.warn("ランキングの名前更新に失敗:", error);
  }
}

function renderMelodyRanking() {
  if (!melodyRankingEl) return;
  melodyRankingEl.replaceChildren();
  if (melodyRankError) {
    const item = document.createElement("li");
    item.className = "melody-rank-empty";
    item.textContent = melodyRankError;
    melodyRankingEl.append(item);
    return;
  }
  if (!melodyRanking.length) {
    const item = document.createElement("li");
    item.className = "melody-rank-empty";
    item.textContent = "まだ記録がないよ。";
    melodyRankingEl.append(item);
    return;
  }
  melodyRanking.forEach((row, index) => {
    const item = document.createElement("li");
    if (row.uid && row.uid === currentUserId) item.classList.add("is-me");
    const name = document.createElement("span");
    name.className = "melody-rank-name";
    name.textContent = `${index + 1}. ${row.nickname || "ゲスト"}`;
    const score = document.createElement("strong");
    score.textContent = `${Number(row.bestScore) || 0}点`;
    item.append(name, score);
    melodyRankingEl.append(item);
  });
}

function publishRhythmRanking() {
  melodyRankError = "";
  melodyRanking = latestUsersDocs
    .map((data) => ({
      uid: data.id,
      nickname: data.nickname,
      bestScore: Number(data.rhythmBest),
    }))
    .filter((row) => Number.isFinite(row.bestScore) && row.bestScore > 0)
    .sort(
      (a, b) =>
        b.bestScore - a.bestScore ||
        String(a.nickname || "").localeCompare(String(b.nickname || ""), "ja"),
    )
    .slice(0, 8);
  renderMelodyRanking();
}

function startMelodyRanking() {
  if (!unsubscribeOnlineUsers) startOnlinePresence();
  publishRhythmRanking();
}

function stopMelodyRanking() {
  melodyRanking = [];
  melodyRankError = "";
}

function showMelodyIntro() {
  melodyPhase = "idle";
  melodySessionScore = 0;
  if (melodyIntroEl) melodyIntroEl.hidden = false;
  if (melodyPlayEl) melodyPlayEl.hidden = true;
  if (melodyDoneEl) melodyDoneEl.hidden = true;
  if (melodyStatusEl) melodyStatusEl.textContent = "";
  renderMelodyScore();
}

function openMelodyMinigame() {
  startMelodyRanking();
  loadOwnMelodyBest();
  if (melodyPhase === "idle") showMelodyIntro();
  else updateMelodyControls();
}

document
  .querySelectorAll(".character-button[data-character='simpy']")
  .forEach((button) => {
    button.addEventListener("click", openSimpyStory);
  });

simpyStoryView?.addEventListener("click", (event) => {
  if (
    event.target.closest(
      "#simpy-story-back, #simpy-story-prev, #simpy-game-start, #simpy-replay, .simpy-clear-panel, #melody-play, #simpy-finish",
    )
  ) {
    return;
  }
  advanceSimpyStory();
});

simpyStoryBack?.addEventListener("click", () => {
  switchUndergroundView("home");
});

simpyStoryPrev?.addEventListener("click", (event) => {
  event.stopPropagation();
  rewindSimpyStory();
});

simpyGameStart?.addEventListener("click", (event) => {
  event.stopPropagation();
  startStoryMelodyGame();
});

simpyReplay?.addEventListener("click", (event) => {
  event.stopPropagation();
  startSimpyStory();
});

document.addEventListener("keydown", (event) => {
  if (!simpyStoryView || simpyStoryView.hidden) return;
  if (isStoryItemRewardOpen()) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  if (event.target.closest?.(".responsive-menu, .modal")) return;
  if (
    event.target.closest?.(
      "#simpy-story-back, #simpy-story-prev, #simpy-game-start, #simpy-replay, #melody-play, #simpy-finish",
    )
  ) {
    return;
  }
  event.preventDefault();
  if (simpyFinish && !simpyFinish.hidden) {
    switchUndergroundView("home");
    return;
  }
  if (simpyGameStart && !simpyGameStart.hidden) {
    startStoryMelodyGame();
    return;
  }
  advanceSimpyStory();
});

melodyListenEl?.addEventListener("click", () => {
  if (melodyPlaying || !melodyTarget.length) return;
  if (melodyPhase === "listen" && melodyRevealed) {
    melodyPhase = "sort";
    if (melodyStatusEl) melodyStatusEl.textContent = "";
    setMelodyInstruction("sort");
    renderMelodyCards();
    updateMelodyControls();
    return;
  }
  playTargetSequence({ replay: melodyRevealed, stay: melodyRevealed });
});
melodySubmitEl?.addEventListener("click", submitMelodyOrder);
simpyFinishHome?.addEventListener("click", (event) => {
  event.stopPropagation();
  switchUndergroundView("home");
});

const RHYTHM_SONG = [
  523.25, 587.33, 659.25, 698.46, 783.99, 698.46, 659.25, 523.25,
];
const RHYTHM_CHART = [
  { good: true, lane: 1 },
  { good: true, lane: 0 },
  { good: false, lane: 2 },
  { good: true, lane: 2 },
  { good: true, lane: 1 },
  { good: false, lane: 0 },
  { good: true, lane: 0 },
  { good: true, lane: 2 },
  { good: false, lane: 1 },
  { good: true, lane: 1 },
  { good: true, lane: 0 },
];
const RHYTHM_FALL_MS = 2600;
const RHYTHM_GAP_MS = 1150;
const RHYTHM_LANE_LEFT = ["20%", "50%", "80%"];

let rhythmPhase = "idle";
let rhythmNotes = [];
let rhythmRaf = 0;
let rhythmLastFrame = 0;
let rhythmElapsed = 0;
let rhythmSpawnIndex = 0;
let rhythmCollected = 0;
let rhythmCombo = 0;
let rhythmPoints = 0;
let rhythmLayers = [];
let rhythmSettled = false;

function renderRhythmHud() {
  if (rhythmComboEl) rhythmComboEl.textContent = `COMBO ${rhythmCombo}`;
  if (rhythmProgressEl)
    rhythmProgressEl.textContent = `${rhythmCollected} / ${RHYTHM_SONG.length}`;
  if (rhythmPointsEl) rhythmPointsEl.textContent = `${rhythmPoints}点`;
  rhythmComboEl?.classList.toggle("is-hot", rhythmCombo >= 2);
  if (rhythmTheme !== "music") return;
  melodySessionScore = rhythmPoints;
  renderMelodyScore();
}

function flashRhythmJudge(text) {
  if (!rhythmJudgeEl) return;
  rhythmJudgeEl.textContent = text;
  rhythmJudgeEl.classList.remove("is-pop");
  void rhythmJudgeEl.offsetWidth;
  rhythmJudgeEl.classList.add("is-pop");
}

function playBuildStrike(index, when) {
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const start = when ?? ctx.currentTime;
  const kind = index % 3;
  if (kind === 0) {
    simpyTone(196, start, 0.09, 0.22, "triangle");
    simpyTone(392, start, 0.05, 0.08, "square");
    return;
  }
  if (kind === 1) {
    simpyTone(880, start, 0.16, 0.12, "triangle");
    simpyTone(1320, start, 0.12, 0.05, "sine");
    return;
  }
  simpyTone(82, start, 0.32, 0.28, "sine");
  simpyTone(55, start, 0.28, 0.16, "triangle");
}

function playBuildPhrase() {
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  for (let index = 0; index < RHYTHM_SONG.length; index += 1) {
    playBuildStrike(index, now + index * 0.28);
  }
}

function playRhythmSuccess(index) {
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  const freq = RHYTHM_SONG[Math.min(index, RHYTHM_SONG.length - 1)];
  simpyTone(freq, now, 0.62, 0.1, "triangle");
  rhythmLayers.forEach((layer) => {
    simpyTone(layer, now, 0.48, 0.032, "sine");
  });
  rhythmLayers.push(freq);
}

function playRhythmWeird() {
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  simpyTone(146, now, 0.22, 0.06, "sawtooth");
  simpyTone(155, now + 0.03, 0.18, 0.04, "square");
}

function playRhythmSong() {
  if (rhythmTheme === "build") {
    playBuildPhrase();
    return;
  }
  const ctx = simpyAudioContext();
  if (!ctx) return;
  const now = ctx.currentTime;
  RHYTHM_SONG.forEach((freq, index) => {
    const start = now + index * 0.28;
    simpyTone(freq, start, 0.5, 0.1, "triangle");
    if (index > 0) simpyTone(RHYTHM_SONG[index - 1], start, 0.34, 0.04, "sine");
  });
}

function clearRhythmNotes() {
  rhythmNotes.forEach((note) => note.el.remove());
  rhythmNotes = [];
}

function stopRhythmGame() {
  if (rhythmRaf) cancelAnimationFrame(rhythmRaf);
  rhythmRaf = 0;
  clearRhythmNotes();
  const interruptPlay = rhythmPhase === "play";
  const stopSound = rhythmPhase === "play" || rhythmPhase === "done";
  if (interruptPlay) {
    rhythmPhase = "idle";
    if (rhythmPlayEl) rhythmPlayEl.hidden = true;
    if (rhythmDoneEl) rhythmDoneEl.hidden = true;
    if (rhythmIntroEl) rhythmIntroEl.hidden = rhythmTheme !== "music";
  }
  if (stopSound) silenceMelody();
}

function noteInRhythmZone(noteEl) {
  if (!rhythmHitZoneEl) return false;
  const noteBox = noteEl.getBoundingClientRect();
  const zoneBox = rhythmHitZoneEl.getBoundingClientRect();
  const center = noteBox.top + noteBox.height / 2;
  return center >= zoneBox.top - 30 && center <= zoneBox.bottom + 16;
}

function removeRhythmNote(note) {
  note.done = true;
  note.el.remove();
  rhythmNotes = rhythmNotes.filter((item) => item !== note);
}

function breakRhythmCombo() {
  rhythmCombo = 0;
  rhythmLayers = [];
  renderRhythmHud();
}

function resolveRhythmNote(note, result) {
  if (note.done || rhythmSettled) return;
  removeRhythmNote(note);
  if (result === "hit") {
    if (rhythmTheme === "build") playBuildStrike(note.soundIndex || 0);
    else playRhythmSuccess(rhythmCollected);
    const buildName = ["トン", "カン", "ドン"][(note.soundIndex || 0) % 3];
    rhythmCollected += 1;
    rhythmCombo += 1;
    rhythmPoints += 100 + (rhythmCombo - 1) * 20;
    flashRhythmJudge(
      rhythmCombo >= 2
        ? `${rhythmCombo} COMBO`
        : rhythmTheme === "build"
          ? `${buildName}！`
          : "いい音！",
    );
    renderRhythmHud();
    return;
  }
  if (result === "bad") {
    playRhythmWeird();
    breakRhythmCombo();
    rhythmPoints = Math.max(0, rhythmPoints - 50);
    flashRhythmJudge(rhythmTheme === "build" ? "崩れちゃった" : "−50");
    renderRhythmHud();
    return;
  }
  breakRhythmCombo();
  flashRhythmJudge(result === "early" ? "はやい" : "ミス");
  renderRhythmHud();
}

function spawnRhythmNote(spec) {
  if (!rhythmLaneEl) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = spec.good ? "rhythm-note is-good" : "rhythm-note is-bad";
  button.style.left = RHYTHM_LANE_LEFT[spec.lane];
  const soundIndex = rhythmGoodSpawn;
  const buildName = ["トン", "カン", "ドン"][soundIndex % 3];
  if (spec.good && rhythmTheme === "build") rhythmGoodSpawn += 1;
  const label = spec.good
    ? rhythmTheme === "build"
      ? buildName
      : "♪"
    : rhythmTheme === "build"
      ? "崩れ"
      : "変な音";
  button.setAttribute("aria-label", label);
  if (rhythmTheme === "build") {
    button.classList.add("is-rock");
    const image = document.createElement("img");
    image.src = spec.good
      ? "./images/hitopy-rock-hit.webp"
      : "./images/hitopy-rock-lose.webp";
    image.alt = "";
    image.draggable = false;
    const caption = document.createElement("span");
    caption.className = "rhythm-note-label";
    caption.textContent = label;
    button.append(image, caption);
  } else {
    button.textContent = label;
  }
  const note = {
    el: button,
    good: spec.good,
    y: -110,
    done: false,
    soundIndex,
  };
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!note.good) {
      resolveRhythmNote(note, "bad");
      return;
    }
    if (noteInRhythmZone(button)) {
      resolveRhythmNote(note, "hit");
      return;
    }
    const noteBox = button.getBoundingClientRect();
    const zoneBox = rhythmHitZoneEl.getBoundingClientRect();
    if (noteBox.bottom < zoneBox.top - 36) return;
    resolveRhythmNote(note, "early");
  });
  rhythmLaneEl.append(button);
  rhythmNotes.push(note);
}

function finishRhythmRun() {
  rhythmPhase = "done";
  rhythmSettled = true;
  if (rhythmRaf) cancelAnimationFrame(rhythmRaf);
  rhythmRaf = 0;
  const built = rhythmCollected >= RHYTHM_SONG.length;
  if (rhythmTheme === "build") {
    if (built) {
      playBuildPhrase();
      finishHitopyBuild();
      return;
    }
    if (rhythmPlayEl) rhythmPlayEl.hidden = true;
    if (rhythmDoneEl) rhythmDoneEl.hidden = false;
    if (rhythmDoneText) {
      rhythmDoneText.textContent =
        "地層が崩れちゃった。もう一度、合図に合わせてトントンしてみて。";
    }
    return;
  }
  if (built) playRhythmSong();
  if (rhythmPlayEl) rhythmPlayEl.hidden = true;
  if (rhythmDoneEl) rhythmDoneEl.hidden = false;
  if (rhythmDoneText) {
    rhythmDoneText.textContent =
      rhythmCollected >= RHYTHM_SONG.length
        ? `一曲あつめたよ。${rhythmPoints}点。`
        : `今回は ${rhythmPoints}点。いい音は ${rhythmCollected} / ${RHYTHM_SONG.length}。`;
  }
  melodySessionScore = rhythmPoints;
  renderMelodyScore();
  saveMelodyBest(rhythmPoints);
}

function settleRhythmChart() {
  if (rhythmSettled) return;
  if (rhythmSpawnIndex < RHYTHM_CHART.length || rhythmNotes.length > 0) return;
  finishRhythmRun();
}

function stepRhythmGame(now) {
  if (rhythmPhase !== "play") return;
  const dt = Math.min(34, rhythmLastFrame ? now - rhythmLastFrame : 16);
  rhythmLastFrame = now;
  rhythmElapsed += dt;
  const travel = Math.max(240, (rhythmLaneEl?.clientHeight || 340) - 8);
  while (
    rhythmSpawnIndex < RHYTHM_CHART.length &&
    rhythmElapsed >= 280 + rhythmSpawnIndex * RHYTHM_GAP_MS
  ) {
    spawnRhythmNote(RHYTHM_CHART[rhythmSpawnIndex]);
    rhythmSpawnIndex += 1;
  }
  [...rhythmNotes].forEach((note) => {
    if (note.done) return;
    note.y += (travel / RHYTHM_FALL_MS) * dt;
    note.el.style.transform = `translate(-50%, ${note.y}px)`;
    if (!rhythmHitZoneEl) return;
    const noteBox = note.el.getBoundingClientRect();
    const zoneBox = rhythmHitZoneEl.getBoundingClientRect();
    const center = noteBox.top + noteBox.height / 2;
    if (center <= zoneBox.bottom + 10) return;
    if (note.good) resolveRhythmNote(note, "miss");
    else {
      removeRhythmNote(note);
      flashRhythmJudge("よけた");
    }
  });
  settleRhythmChart();
  if (rhythmPhase === "play") rhythmRaf = requestAnimationFrame(stepRhythmGame);
}

function startRhythmGame() {
  simpyAudioContext();
  if (rhythmRaf) cancelAnimationFrame(rhythmRaf);
  clearRhythmNotes();
  rhythmPhase = "play";
  rhythmSettled = false;
  rhythmCollected = 0;
  rhythmCombo = 0;
  rhythmPoints = 0;
  rhythmLayers = [];
  rhythmSpawnIndex = 0;
  rhythmGoodSpawn = 0;
  rhythmElapsed = 0;
  rhythmLastFrame = 0;
  if (rhythmIntroEl) rhythmIntroEl.hidden = true;
  if (rhythmDoneEl) rhythmDoneEl.hidden = true;
  if (rhythmPlayEl) rhythmPlayEl.hidden = false;
  if (rhythmJudgeEl) rhythmJudgeEl.textContent = "";
  renderRhythmHud();
  rhythmRaf = requestAnimationFrame(stepRhythmGame);
}

const hitopyStoryLines = [
  "やあ。ぼくはHITOPY。地底に住むみんなの家を建てているんだ。",
  "それじゃ、建築現場に行こう！",
  "地底の建築には、地上の建築とは違うルールがあるよ。",
  "地下の土はとても繊細で、適当なタイミングで叩くと地層が崩れちゃう。",
  "地底の家はね、決まったリズムで叩かないと崩れちゃうんだ。",
  "ぼくが合図を出すから、タイミングよくトントンしてみて！",
  "落ちてくる音が光る輪に重なったらクリック。音はトン、カン、ドン。崩れそうな印は押さないで。",
  "準備はいいかな。ゲームスタートを押して、いっしょに家を建てよう。",
];
const HITOPY_SCENE_LINE = 2;

const hitopyDialogue = document.getElementById("hitopy-dialogue");
const hitopyDialogueText = document.getElementById("hitopy-dialogue-text");
const hitopyDialogueNext = document.getElementById("hitopy-dialogue-next");
const hitopyStoryBack = document.getElementById("hitopy-story-back");
const hitopyStoryPrev = document.getElementById("hitopy-story-prev");
const hitopyGameStart = document.getElementById("hitopy-game-start");
const hitopyGame = document.getElementById("hitopy-game");
const hitopyFinish = document.getElementById("hitopy-finish");
const hitopyFinishMessage = document.getElementById("hitopy-finish-message");
const hitopyFinishHome = document.getElementById("hitopy-finish-home");
const hitopyClearPanel = document.getElementById("hitopy-clear-panel");
const hitopyReplay = document.getElementById("hitopy-replay");
let hitopyStoryIndex = 0;
let hitopyPlaying = false;
let hitopyShowingClear = false;

function isHitopyStoryCleared() {
  if (currentUserData?.hitopyCleared) return true;
  if (!progressCanBeSaved()) return false;
  try {
    return localStorage.getItem(storyClearStorageKey("hitopyCleared")) === "1";
  } catch {
    return false;
  }
}

function setHitopyBuildingLook(building) {
  const character = hitopyStoryView?.querySelector(".hitopy-story-character");
  if (!character) return;
  character.src = building
    ? "./images/hitopykentiku.webp"
    : "./images/white.webp";
}

function stopHitopyGame() {
  hitopyPlaying = false;
  if (rhythmTheme === "build") stopRhythmGame();
  hitopyStoryView?.classList.remove("is-playing");
  syncHitopyScene();
  setHitopyBuildingLook(false);
  if (hitopyGame) hitopyGame.hidden = true;
  if (hitopyFinish) hitopyFinish.hidden = true;
  syncBgm();
}

function updateHitopyPrev() {
  if (!hitopyStoryPrev) return;
  const inDialogue =
    !hitopyPlaying &&
    !hitopyShowingClear &&
    hitopyFinish?.hidden !== false &&
    storyThanks?.key !== "hitopy";
  hitopyStoryPrev.hidden = !inDialogue;
  hitopyStoryPrev.disabled = hitopyStoryIndex <= 0;
}

function sayHitopy(message, hint = "") {
  if (!hitopyDialogueText) return;
  setStoryDialogue(hitopyDialogueText, message);
  if (!hitopyDialogueNext) return;
  hitopyDialogueNext.hidden = !hint;
  setDialogueCue(hitopyDialogueNext, hint);
  hitopyDialogueNext.classList.remove("is-more");
  updateHitopyPrev();
}

function sayHitopyThanks(line, more) {
  if (hitopyDialogue) hitopyDialogue.hidden = false;
  if (hitopyFinish) hitopyFinish.hidden = true;
  if (hitopyClearPanel) hitopyClearPanel.hidden = true;
  if (hitopyGame) hitopyGame.hidden = true;
  if (hitopyGameStart) hitopyGameStart.hidden = true;
  hitopyStoryView?.classList.remove("is-playing");
  hitopyStoryView?.classList.add("is-built");
  syncHitopyScene();
  sayHitopy(line, "click");
  hitopyDialogueNext?.classList.toggle("is-more", more);
}

function finishHitopyThanks(alreadyCleared) {
  if (hitopyDialogue) hitopyDialogue.hidden = true;
  if (
    presentStoryReward("hitopy", () => {
      stopHitopyGame();
      switchUndergroundView("home");
    })
  )
    return;
  if (alreadyCleared) {
    showRepeatClearFinale("hitopy");
    return;
  }
  if (hitopyFinishMessage) {
    hitopyFinishMessage.textContent = `ありがとう。家が建ったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (hitopyFinish) hitopyFinish.hidden = false;
  hitopyFinishHome?.focus();
}

function syncHitopyScene() {
  const built = hitopyStoryView?.classList.contains("is-built");
  const atSite =
    !built && (hitopyPlaying || hitopyStoryIndex >= HITOPY_SCENE_LINE);
  hitopyStoryView?.classList.toggle("is-site", Boolean(atSite));
}

function renderHitopyStory() {
  const isLast = hitopyStoryIndex >= hitopyStoryLines.length - 1;
  const showStart = isLast && !hitopyPlaying && hitopyFinish?.hidden !== false;
  syncHitopyScene();
  setStoryDialogue(hitopyDialogueText, hitopyStoryLines[hitopyStoryIndex]);
  hitopyGameStart.hidden = !showStart;
  hitopyDialogueNext.hidden = hitopyPlaying;
  setDialogueCue(hitopyDialogueNext, "click");
  hitopyDialogueNext.classList.toggle(
    "is-more",
    !isLast && !showStart && !hitopyPlaying,
  );
  updateHitopyPrev();
}

function startHitopyStory() {
  hideRepeatClearFinale();
  if (storyThanks?.key === "hitopy") cancelStoryThanks();
  activeStoryId = "hitopy";
  hitopyStoryIndex = 0;
  hitopyShowingClear = false;
  stopHitopyGame();
  if (hitopyDialogue) hitopyDialogue.hidden = false;
  if (hitopyClearPanel) hitopyClearPanel.hidden = true;
  hitopyStoryView?.classList.remove("is-cleared", "is-built");
  renderHitopyStory();
  switchUndergroundView("story");
}

function showHitopyClearScreen() {
  hideRepeatClearFinale();
  activeStoryId = "hitopy";
  hitopyShowingClear = true;
  stopHitopyGame();
  hitopyStoryView?.classList.add("is-built");
  syncHitopyScene();
  switchUndergroundView("story");
  if (
    beginStoryThanks("hitopy", sayHitopyThanks, () => {
      if (hitopyDialogue) hitopyDialogue.hidden = true;
      if (
        presentStoryReward("hitopy", () => {
          stopHitopyGame();
          switchUndergroundView("home");
        })
      )
        return;
      if (hitopyClearPanel) hitopyClearPanel.hidden = false;
      hitopyStoryView?.classList.add("is-cleared", "is-built");
    })
  )
    return;
  if (hitopyDialogue) hitopyDialogue.hidden = true;
  if (hitopyClearPanel) hitopyClearPanel.hidden = false;
  hitopyStoryView?.classList.add("is-cleared", "is-built");
}

function openHitopyStory() {
  if (isHitopyStoryCleared()) {
    showHitopyClearScreen();
    return;
  }
  startHitopyStory();
}

function advanceHitopyStory() {
  if (storyThanks?.key === "hitopy") {
    advanceStoryThanks();
    return;
  }
  if (hitopyPlaying || hitopyShowingClear || hitopyFinish?.hidden === false)
    return;
  if (hitopyStoryIndex >= hitopyStoryLines.length - 1) return;
  hitopyStoryIndex += 1;
  renderHitopyStory();
}

function rewindHitopyStory() {
  if (storyThanks?.key === "hitopy") return;
  if (hitopyPlaying || hitopyShowingClear) return;
  if (hitopyStoryIndex <= 0) return;
  hitopyStoryIndex -= 1;
  renderHitopyStory();
}

function startHitopyGame() {
  hitopyPlaying = true;
  hitopyShowingClear = false;
  hitopyStoryView?.classList.add("is-playing");
  hitopyStoryView?.classList.remove("is-cleared", "is-built");
  syncHitopyScene();
  if (hitopyDialogue) hitopyDialogue.hidden = false;
  if (hitopyClearPanel) hitopyClearPanel.hidden = true;
  if (hitopyFinish) hitopyFinish.hidden = true;
  if (hitopyGame) hitopyGame.hidden = false;
  if (hitopyGameStart) hitopyGameStart.hidden = true;
  setHitopyBuildingLook(true);
  sayHitopy("光る輪に重なったらクリック。トン、カン、ドン。崩れは押さないで。");
  bindRhythmStage(rhythmBuildStage);
  startRhythmGame();
  syncBgm();
}

function finishHitopyBuild() {
  if (!hitopyPlaying) return;
  const already = isHitopyStoryCleared();
  if (!already) awardStoryFriendship("hitopyCleared", hitopyFinishMessage);
  hitopyPlaying = false;
  hitopyStoryView?.classList.remove("is-playing");
  hitopyStoryView?.classList.add("is-built");
  syncBgm();
  syncHitopyScene();
  setHitopyBuildingLook(false);
  if (hitopyGame) hitopyGame.hidden = true;
  if (
    beginStoryThanks("hitopy", sayHitopyThanks, () =>
      finishHitopyThanks(already),
    )
  )
    return;
  if (already) {
    showRepeatClearFinale("hitopy");
    return;
  }
  if (hitopyDialogue) hitopyDialogue.hidden = true;
  if (hitopyFinishMessage) {
    hitopyFinishMessage.textContent = `ありがとう。家が建ったよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (hitopyFinish) hitopyFinish.hidden = false;
  hitopyFinishHome?.focus();
}

document
  .querySelectorAll(".character-button[data-character='hitopy']")
  .forEach((button) => {
    button.addEventListener("click", openHitopyStory);
  });

hitopyStoryView?.addEventListener("click", (event) => {
  if (
    event.target.closest(
      "#hitopy-story-back, #hitopy-story-prev, #hitopy-game-start, #hitopy-game, #hitopy-finish, #hitopy-clear-panel",
    )
  ) {
    return;
  }
  advanceHitopyStory();
});

hitopyStoryBack?.addEventListener("click", () => {
  stopHitopyGame();
  switchUndergroundView("home");
});

hitopyStoryPrev?.addEventListener("click", (event) => {
  event.stopPropagation();
  rewindHitopyStory();
});

hitopyGameStart?.addEventListener("click", (event) => {
  event.stopPropagation();
  startHitopyGame();
});

hitopyReplay?.addEventListener("click", (event) => {
  event.stopPropagation();
  startHitopyStory();
});

document
  .getElementById("hitopy-rhythm-again")
  ?.addEventListener("click", (event) => {
    event.stopPropagation();
    bindRhythmStage(rhythmBuildStage);
    startRhythmGame();
  });

hitopyFinishHome?.addEventListener("click", (event) => {
  event.stopPropagation();
  stopHitopyGame();
  switchUndergroundView("home");
});

document.addEventListener("keydown", (event) => {
  if (!hitopyStoryView || hitopyStoryView.hidden) return;
  if (isStoryItemRewardOpen()) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  if (event.target.closest?.(".responsive-menu, .modal")) return;
  if (
    event.target.closest?.(
      "#hitopy-story-back, #hitopy-story-prev, #hitopy-game-start, #hitopy-game, #hitopy-finish-home, #hitopy-replay",
    )
  ) {
    return;
  }
  event.preventDefault();
  if (hitopyFinish && !hitopyFinish.hidden) {
    stopHitopyGame();
    switchUndergroundView("home");
    return;
  }
  if (hitopyGameStart && !hitopyGameStart.hidden) {
    startHitopyGame();
    return;
  }
  advanceHitopyStory();
});

const NASUPY_MIX_DIR = "./調合ゲーム素材";
const NASUPY_INGREDIENTS = [
  { id: "01", name: "むらさききのこ" },
  { id: "02", name: "くすりのバケツ" },
  { id: "03", name: "まきひげの葉" },
  { id: "04", name: "切り株" },
  { id: "05", name: "とろけるビン" },
  { id: "06", name: "ランプ" },
];

const nasupyStoryLines = [
  "診療室へようこそ。ぼくはNASUPY。植物のお医者さんだよ。",
  "具合の悪い葉っぱたちが、新しい薬を待っているんだ。",
  "このボウルで、材料をふたつ調合する。まわりに並んだものを、ボウルへドラッグしてね。",
  "ひとつ入れると、ボウルの中身が変わる。もうひとつ入れて、薬になる組み合わせを探そう。",
  "準備はいいかな。ゲームスタートを押して、新しい薬作りを手伝って。",
];

const nasupyDialogue = document.getElementById("nasupy-dialogue");
const nasupyDialogueText = document.getElementById("nasupy-dialogue-text");
const nasupyDialogueNext = document.getElementById("nasupy-dialogue-next");
const nasupyStoryBack = document.getElementById("nasupy-story-back");
const nasupyStoryPrev = document.getElementById("nasupy-story-prev");
const nasupyGameStart = document.getElementById("nasupy-game-start");
const nasupyGame = document.getElementById("nasupy-game");
const nasupyItems = document.getElementById("nasupy-items");
const nasupyBowlSlot = document.getElementById("nasupy-bowl-slot");
const nasupyBowlImage = document.getElementById("nasupy-bowl-image");
const nasupyHintOpen = document.getElementById("nasupy-hint-open");
const nasupyHintDialog = document.getElementById("nasupy-hint-dialog");
const nasupyHintClose = document.getElementById("nasupy-hint-close");
const nasupyFinish = document.getElementById("nasupy-finish");
const nasupyFinishMessage = document.getElementById("nasupy-finish-message");
const nasupyFinishHome = document.getElementById("nasupy-finish-home");
const nasupyClearPanel = document.getElementById("nasupy-clear-panel");
const nasupyReplay = document.getElementById("nasupy-replay");
let nasupyStoryIndex = 0;
let nasupyPlaying = false;
let nasupyShowingClear = false;
let nasupyFirstId = "";
let nasupyLocked = false;
let nasupyTimers = [];
let nasupyDrag = null;

function nasupyArt(file) {
  return `${NASUPY_MIX_DIR}/${file}`;
}

function isNasupyStoryCleared() {
  if (currentUserData?.nasupyCleared) return true;
  if (!progressCanBeSaved()) return false;
  try {
    return localStorage.getItem(storyClearStorageKey("nasupyCleared")) === "1";
  } catch {
    return false;
  }
}

function clearNasupyTimers() {
  nasupyTimers.forEach((id) => window.clearTimeout(id));
  nasupyTimers = [];
}

function queueNasupy(action, delay) {
  const timer = window.setTimeout(() => {
    nasupyTimers = nasupyTimers.filter((id) => id !== timer);
    action();
  }, delay);
  nasupyTimers.push(timer);
}

function clearNasupyDrag() {
  document.removeEventListener("pointerdown", noteNasupyPinch);
  document.removeEventListener("pointermove", moveNasupyDrag);
  document.removeEventListener("pointerup", endNasupyDrag);
  document.removeEventListener("pointercancel", endNasupyDrag);
  nasupyDrag?.ghost?.remove();
  nasupyDrag = null;
  nasupyBowlSlot?.classList.remove("is-hot");
}

function noteNasupyPinch(event) {
  if (
    !nasupyDrag ||
    nasupyDrag.native ||
    event.pointerId === nasupyDrag.pointerId
  )
    return;
  clearNasupyDrag();
}

function armNasupyDrag(event) {
  if (!nasupyDrag || nasupyDrag.armed || nasupyDrag.native) return;
  nasupyDrag.armed = true;
  if (event.pointerType !== "mouse") event.preventDefault();
  const image = nasupyDrag.item.querySelector("img");
  const ghost = image?.cloneNode(true);
  if (!ghost) return;
  ghost.className = "nasupy-drag-ghost";
  ghost.alt = "";
  ghost.style.width = `${image.getBoundingClientRect().width}px`;
  ghost.style.height = "auto";
  document.body.append(ghost);
  nasupyDrag.ghost = ghost;
  positionNasupyGhost(ghost, event.clientX, event.clientY);
}

function setNasupyBowl(file, alt) {
  if (!nasupyBowlImage) return;
  nasupyBowlImage.alt = alt;
  nasupyBowlImage.src = nasupyArt(file);
}

function resetNasupyBoard() {
  clearNasupyTimers();
  clearNasupyDrag();
  nasupyLocked = false;
  nasupyFirstId = "";
  setNasupyBowl("nasupy-bowl.webp", "調合のボウル");
  nasupyItems?.querySelectorAll(".nasupy-item").forEach((item) => {
    item.classList.remove("is-used");
  });
}

function closeNasupyHint() {
  if (nasupyHintDialog?.open) nasupyHintDialog.close();
}

function stopNasupyGame() {
  nasupyPlaying = false;
  nasupyLocked = false;
  clearNasupyTimers();
  clearNasupyDrag();
  closeNasupyHint();
  nasupyStoryView?.classList.remove("is-playing");
  if (nasupyGame) nasupyGame.hidden = true;
  if (nasupyFinish) nasupyFinish.hidden = true;
  syncBgm();
}

function updateNasupyPrev() {
  if (!nasupyStoryPrev) return;
  const inDialogue =
    !nasupyPlaying &&
    !nasupyShowingClear &&
    nasupyFinish?.hidden !== false &&
    storyThanks?.key !== "nasupy";
  nasupyStoryPrev.hidden = !inDialogue;
  nasupyStoryPrev.disabled = nasupyStoryIndex <= 0;
}

function sayNasupy(message, hint = "") {
  if (!nasupyDialogueText) return;
  setStoryDialogue(nasupyDialogueText, message);
  if (!nasupyDialogueNext) return;
  nasupyDialogueNext.hidden = !hint;
  setDialogueCue(nasupyDialogueNext, hint);
  nasupyDialogueNext.classList.remove("is-more");
  updateNasupyPrev();
}

function sayNasupyThanks(line, more) {
  if (nasupyDialogue) nasupyDialogue.hidden = false;
  if (nasupyFinish) nasupyFinish.hidden = true;
  if (nasupyClearPanel) nasupyClearPanel.hidden = true;
  if (nasupyGame) nasupyGame.hidden = true;
  if (nasupyGameStart) nasupyGameStart.hidden = true;
  nasupyStoryView?.classList.remove("is-playing");
  sayNasupy(line, "click");
  nasupyDialogueNext?.classList.toggle("is-more", more);
}

function finishNasupyThanks(alreadyCleared) {
  if (nasupyDialogue) nasupyDialogue.hidden = true;
  if (
    presentStoryReward("nasupy", () => {
      stopNasupyGame();
      switchUndergroundView("home");
    })
  )
    return;
  if (alreadyCleared) {
    showRepeatClearFinale("nasupy");
    return;
  }
  if (nasupyFinishMessage) {
    nasupyFinishMessage.textContent = `ありがとう。新しい薬ができたよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (nasupyFinish) nasupyFinish.hidden = false;
  nasupyFinishHome?.focus();
}

function renderNasupyStory() {
  const isLast = nasupyStoryIndex >= nasupyStoryLines.length - 1;
  const showStart = isLast && !nasupyPlaying && nasupyFinish?.hidden !== false;
  setStoryDialogue(nasupyDialogueText, nasupyStoryLines[nasupyStoryIndex]);
  nasupyGameStart.hidden = !showStart;
  nasupyDialogueNext.hidden = nasupyPlaying;
  setDialogueCue(nasupyDialogueNext, "click");
  nasupyDialogueNext.classList.toggle(
    "is-more",
    !isLast && !showStart && !nasupyPlaying,
  );
  updateNasupyPrev();
}

function startNasupyStory() {
  hideRepeatClearFinale();
  if (storyThanks?.key === "nasupy") cancelStoryThanks();
  activeStoryId = "nasupy";
  nasupyStoryIndex = 0;
  nasupyShowingClear = false;
  stopNasupyGame();
  resetNasupyBoard();
  if (nasupyDialogue) nasupyDialogue.hidden = false;
  if (nasupyClearPanel) nasupyClearPanel.hidden = true;
  nasupyStoryView?.classList.remove("is-cleared");
  renderNasupyStory();
  switchUndergroundView("story");
}

function showNasupyClearScreen() {
  hideRepeatClearFinale();
  activeStoryId = "nasupy";
  nasupyShowingClear = true;
  stopNasupyGame();
  switchUndergroundView("story");
  if (
    beginStoryThanks("nasupy", sayNasupyThanks, () => {
      if (nasupyDialogue) nasupyDialogue.hidden = true;
      if (
        presentStoryReward("nasupy", () => {
          stopNasupyGame();
          switchUndergroundView("home");
        })
      )
        return;
      if (nasupyClearPanel) nasupyClearPanel.hidden = false;
      nasupyStoryView?.classList.add("is-cleared");
    })
  )
    return;
  if (nasupyDialogue) nasupyDialogue.hidden = true;
  if (nasupyClearPanel) nasupyClearPanel.hidden = false;
  nasupyStoryView?.classList.add("is-cleared");
}

function openNasupyStory() {
  if (isNasupyStoryCleared()) {
    showNasupyClearScreen();
    return;
  }
  startNasupyStory();
}

function advanceNasupyStory() {
  if (storyThanks?.key === "nasupy") {
    advanceStoryThanks();
    return;
  }
  if (nasupyPlaying || nasupyShowingClear || nasupyFinish?.hidden === false)
    return;
  if (nasupyStoryIndex >= nasupyStoryLines.length - 1) return;
  nasupyStoryIndex += 1;
  renderNasupyStory();
}

function rewindNasupyStory() {
  if (storyThanks?.key === "nasupy") return;
  if (nasupyPlaying || nasupyShowingClear) return;
  if (nasupyStoryIndex <= 0) return;
  nasupyStoryIndex -= 1;
  renderNasupyStory();
}

function finishNasupyGame() {
  if (!nasupyPlaying) return;
  closeNasupyHint();
  const already = isNasupyStoryCleared();
  if (!already) awardStoryFriendship("nasupyCleared", nasupyFinishMessage);
  nasupyPlaying = false;
  nasupyLocked = true;
  clearNasupyDrag();
  syncBgm();
  if (nasupyGame) nasupyGame.hidden = true;
  nasupyStoryView?.classList.remove("is-playing");
  if (
    beginStoryThanks("nasupy", sayNasupyThanks, () =>
      finishNasupyThanks(already),
    )
  )
    return;
  if (already) {
    showRepeatClearFinale("nasupy");
    return;
  }
  if (nasupyDialogue) nasupyDialogue.hidden = true;
  if (nasupyFinishMessage) {
    nasupyFinishMessage.textContent = `ありがとう。新しい薬ができたよ。友情ポイントを${STORY_FRIENDSHIP_REWARD}%あげるね。`;
  }
  if (nasupyFinish) nasupyFinish.hidden = false;
  nasupyFinishHome?.focus();
}

function placeNasupyIngredient(id) {
  if (nasupyLocked || !nasupyPlaying) return;
  const item = nasupyItems?.querySelector(`[data-item="${id}"]`);
  if (!item || item.classList.contains("is-used")) return;

  if (!nasupyFirstId) {
    nasupyFirstId = id;
    item.classList.add("is-used");
    setNasupyBowl(`nasupy-item${id}-mix.webp`, "材料が入ったボウル");
    sayNasupy("ひとつ入った。もうひとつ、ボウルに入れてみて。");
    return;
  }

  item.classList.add("is-used");
  nasupyLocked = true;
  const success =
    nasupyFirstId !== id &&
    (nasupyFirstId === "02" || nasupyFirstId === "03") &&
    (id === "02" || id === "03");
  if (!success) {
    setNasupyBowl("nasupy-error.webp", "調合失敗");
    sayNasupy("これは新しい薬にならなかった。もう一度、ふたつ選んでみて。");
    queueNasupy(() => {
      if (!nasupyPlaying) return;
      resetNasupyBoard();
      sayNasupy("材料をボウルへドラッグして、ふたつ調合してね。");
    }, 2200);
    return;
  }

  setNasupyBowl("nasupy-thinking.webp", "調合を考えている");
  sayNasupy("この組み合わせだ。少し、考えさせて。");
  queueNasupy(() => {
    if (!nasupyPlaying) return;
    setNasupyBowl("nasupy-success.webp", "新しい薬ができた");
    sayNasupy("できた。植物たちのための、新しい薬だよ。");
    queueNasupy(finishNasupyGame, 1200);
  }, 1500);
}

function nasupyPointerHitsBowl(x, y) {
  const pad = 72;
  const rects = [nasupyBowlImage, nasupyBowlSlot]
    .map((element) => element?.getBoundingClientRect())
    .filter((rect) => rect && rect.width > 0 && rect.height > 0);
  return rects.some(
    (rect) =>
      x >= rect.left - pad &&
      x <= rect.right + pad &&
      y >= rect.top - pad &&
      y <= rect.bottom + pad,
  );
}

function positionNasupyGhost(ghost, x, y) {
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
}

function beginNasupyDrag(event) {
  if (nasupyLocked || !nasupyPlaying) return;
  if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0))
    return;
  const item = event.currentTarget;
  if (item.classList.contains("is-used")) return;
  event.stopPropagation();
  nasupyDrag = {
    id: item.dataset.item,
    ghost: null,
    item,
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    originX: event.clientX,
    originY: event.clientY,
    native: false,
    armed: false,
  };
  document.addEventListener("pointerdown", noteNasupyPinch);
  document.addEventListener("pointermove", moveNasupyDrag);
  document.addEventListener("pointerup", endNasupyDrag);
  document.addEventListener("pointercancel", endNasupyDrag);
}

function moveNasupyDrag(event) {
  if (
    !nasupyDrag ||
    event.pointerId !== nasupyDrag.pointerId ||
    nasupyDrag.native
  )
    return;
  if (!nasupyDrag.armed) {
    if (
      Math.hypot(
        event.clientX - nasupyDrag.originX,
        event.clientY - nasupyDrag.originY,
      ) < 8
    )
      return;
    armNasupyDrag(event);
  }
  nasupyDrag.x = event.clientX;
  nasupyDrag.y = event.clientY;
  if (nasupyDrag.ghost)
    positionNasupyGhost(nasupyDrag.ghost, event.clientX, event.clientY);
  nasupyBowlSlot?.classList.toggle(
    "is-hot",
    nasupyPointerHitsBowl(event.clientX, event.clientY),
  );
}

function endNasupyDrag(event) {
  if (!nasupyDrag || nasupyDrag.native) return;
  if (event.pointerId !== undefined && event.pointerId !== nasupyDrag.pointerId)
    return;
  const armed = nasupyDrag.armed;
  const x = event.clientX || nasupyDrag.x;
  const y = event.clientY || nasupyDrag.y;
  const id = nasupyDrag.id;
  const dropped =
    armed && event.type !== "pointercancel" && nasupyPointerHitsBowl(x, y);
  clearNasupyDrag();
  if (dropped) placeNasupyIngredient(id);
}

function beginNasupyNativeDrag(event) {
  const item = event.currentTarget;
  if (nasupyLocked || !nasupyPlaying || item.classList.contains("is-used")) {
    event.preventDefault();
    return;
  }
  event.dataTransfer.setData("application/x-nasupy-item", item.dataset.item);
  event.dataTransfer.setData("text/plain", item.dataset.item);
  event.dataTransfer.effectAllowed = "copy";
  const image = item.querySelector("img");
  if (image)
    event.dataTransfer.setDragImage(image, image.width / 2, image.height / 2);
  if (nasupyDrag?.ghost) nasupyDrag.ghost.remove();
  nasupyDrag = {
    id: item.dataset.item,
    ghost: null,
    item,
    pointerId: null,
    x: 0,
    y: 0,
    native: true,
  };
}

function allowNasupyDrop(event) {
  if (!nasupyPlaying || nasupyLocked) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  nasupyBowlSlot?.classList.add("is-hot");
}

function dropNasupyIngredient(event) {
  if (!nasupyPlaying || nasupyLocked) return;
  event.preventDefault();
  event.stopPropagation();
  const id =
    event.dataTransfer?.getData("application/x-nasupy-item") ||
    event.dataTransfer?.getData("text/plain");
  clearNasupyDrag();
  if (id) placeNasupyIngredient(id);
}

function buildNasupyItems() {
  if (!nasupyItems || nasupyItems.childElementCount) return;
  NASUPY_INGREDIENTS.forEach((ingredient) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "nasupy-item";
    button.draggable = true;
    button.dataset.item = ingredient.id;
    button.setAttribute("aria-label", ingredient.name);
    const image = document.createElement("img");
    image.src = nasupyArt(`nasupy-item${ingredient.id}.webp`);
    image.alt = "";
    image.draggable = true;
    button.append(image);
    button.addEventListener("pointerdown", beginNasupyDrag);
    button.addEventListener("dragstart", beginNasupyNativeDrag);
    button.addEventListener("dragend", () => {
      if (nasupyDrag?.native) clearNasupyDrag();
    });
    button.addEventListener("click", (event) => event.stopPropagation());
    nasupyItems.append(button);
  });
  if (!nasupyBowlSlot.dataset.dropReady) {
    nasupyBowlSlot.dataset.dropReady = "1";
    nasupyBowlSlot.addEventListener("dragenter", allowNasupyDrop);
    nasupyBowlSlot.addEventListener("dragover", allowNasupyDrop);
    nasupyBowlSlot.addEventListener("dragleave", () =>
      nasupyBowlSlot.classList.remove("is-hot"),
    );
    nasupyBowlSlot.addEventListener("drop", dropNasupyIngredient);
  }
}

function startNasupyGame() {
  buildNasupyItems();
  nasupyPlaying = true;
  nasupyShowingClear = false;
  nasupyStoryView?.classList.add("is-playing");
  nasupyStoryView?.classList.remove("is-cleared");
  if (nasupyDialogue) nasupyDialogue.hidden = false;
  if (nasupyClearPanel) nasupyClearPanel.hidden = true;
  if (nasupyFinish) nasupyFinish.hidden = true;
  if (nasupyGame) nasupyGame.hidden = false;
  if (nasupyGameStart) nasupyGameStart.hidden = true;
  resetNasupyBoard();
  sayNasupy("材料をボウルへドラッグして、ふたつ調合してね。");
  syncBgm();
}

document
  .querySelectorAll(".character-button[data-character='nasupy']")
  .forEach((button) => {
    button.addEventListener("click", openNasupyStory);
  });

nasupyStoryView?.addEventListener("dragover", (event) => {
  if (!nasupyPlaying || nasupyLocked || event.target.closest(".nasupy-item"))
    return;
  allowNasupyDrop(event);
});

nasupyStoryView?.addEventListener("drop", (event) => {
  if (!nasupyPlaying || event.target.closest(".nasupy-item")) return;
  dropNasupyIngredient(event);
});

nasupyStoryView?.addEventListener("click", (event) => {
  if (
    event.target.closest(
      "#nasupy-story-back, #nasupy-story-prev, #nasupy-game-start, #nasupy-game, #nasupy-hint-dialog, #nasupy-finish, #nasupy-clear-panel",
    )
  ) {
    return;
  }
  advanceNasupyStory();
});

nasupyStoryBack?.addEventListener("click", () => {
  stopNasupyGame();
  switchUndergroundView("home");
});

nasupyStoryPrev?.addEventListener("click", (event) => {
  event.stopPropagation();
  rewindNasupyStory();
});

nasupyGameStart?.addEventListener("click", (event) => {
  event.stopPropagation();
  startNasupyGame();
});

nasupyHintOpen?.addEventListener("click", (event) => {
  event.stopPropagation();
  nasupyHintDialog?.showModal();
});

nasupyHintClose?.addEventListener("click", (event) => {
  event.stopPropagation();
  closeNasupyHint();
});

nasupyHintDialog?.addEventListener("click", (event) => {
  if (event.target === nasupyHintDialog) closeNasupyHint();
});

nasupyHintDialog?.addEventListener("cancel", (event) => {
  event.stopPropagation();
});

nasupyReplay?.addEventListener("click", (event) => {
  event.stopPropagation();
  startNasupyStory();
});

nasupyFinishHome?.addEventListener("click", (event) => {
  event.stopPropagation();
  stopNasupyGame();
  switchUndergroundView("home");
});

document.addEventListener("keydown", (event) => {
  if (!nasupyStoryView || nasupyStoryView.hidden) return;
  if (isStoryItemRewardOpen()) return;
  if (event.key !== "Enter" && event.key !== " ") return;
  if (event.target.closest?.(".responsive-menu, .modal")) return;
  if (
    event.target.closest?.(
      "#nasupy-story-back, #nasupy-story-prev, #nasupy-game-start, #nasupy-game, #nasupy-hint-dialog, #nasupy-finish-home, #nasupy-replay",
    )
  ) {
    return;
  }
  event.preventDefault();
  if (nasupyFinish && !nasupyFinish.hidden) {
    stopNasupyGame();
    switchUndergroundView("home");
    return;
  }
  if (nasupyGameStart && !nasupyGameStart.hidden) {
    startNasupyGame();
    return;
  }
  advanceNasupyStory();
});

// フレーム付きカメラ（「スマホで保存」を選んだ写真だけ24時間共有する）
const cameraVideo = document.getElementById("camera-video");
const cameraResult = document.getElementById("camera-result");
const cameraStage = document.getElementById("camera-stage");
const cameraMessage = document.getElementById("camera-message");
const cameraCountdown = document.getElementById("camera-countdown");

function placeCameraActivityClaim() {
  const button = document.getElementById("activity-claim");
  const note = document.getElementById("activity-claim-note");
  if (!button) return;
  const besideTimer =
    homeScreen.classList.contains("camera-mode") &&
    window.matchMedia("(min-width: 851px)").matches &&
    cameraCountdown;
  button.classList.toggle("is-by-timer", Boolean(besideTimer));
  note?.classList.toggle("is-by-timer", Boolean(besideTimer));
  if (!besideTimer) {
    button.style.left = "";
    button.style.top = "";
    button.style.right = "";
    if (note) {
      note.style.left = "";
      note.style.top = "";
      note.style.right = "";
    }
    return;
  }
  const timer = cameraCountdown.getBoundingClientRect();
  const size = button.getBoundingClientRect().width || 86;
  const gap = 32;
  const left = timer.left + (timer.width - size) / 2;
  const top = timer.bottom + gap;
  button.style.right = "auto";
  button.style.left = `${Math.round(left)}px`;
  button.style.top = `${Math.round(top)}px`;
  if (!note) return;
  if (note.hidden) {
    note.style.left = "";
    note.style.top = "";
    note.style.right = "";
    return;
  }
  const noteBox = note.getBoundingClientRect();
  note.style.right = "auto";
  note.style.top = `${Math.round(top + (size - noteBox.height) / 2)}px`;
  note.style.left = `${Math.round(left - noteBox.width - 12)}px`;
}

window.addEventListener("resize", placeCameraActivityClaim);

const shutterSound = new Audio("./Camera-Film03/Camera-Film03-1.mp3");
shutterSound.preload = "auto";

function primeCameraShutter() {
  shutterSound.volume = 0;
  const started = shutterSound.play();
  if (!started) return;
  started
    .then(() => {
      shutterSound.pause();
      shutterSound.currentTime = 0;
      shutterSound.volume = 1;
    })
    .catch(() => {
      shutterSound.volume = 1;
    });
}

function playShutterSound() {
  shutterSound.pause();
  shutterSound.currentTime = 0;
  shutterSound.volume = 1;
  shutterSound.play().catch(() => {});
}

let bgmPreview = location.hash === "#bgm";
const BGM_VOLUME = 0.4;
const bgmTracks = {
  ambient: new Audio(
    "./freegamebgm/cyberwave-orchestra-puzzle-game-loop-bright-casual-video-game-music-249201.mp3",
  ),
  story: new Audio(
    "./freegamebgm/cyberwave-orchestra-upbeat-background-loop-casual-video-game-music-249200.mp3",
  ),
  scene: new Audio(
    "./freegamebgm/turning_pages-lofi-trainer-journey-462730.mp3",
  ),
};
Object.values(bgmTracks).forEach((audio) => {
  audio.loop = true;
  audio.preload = "auto";
  audio.volume = bgmPreview ? 0 : BGM_VOLUME;
});

const BGM_FADE_OUT = 1.9;
const BGM_FADE_IN = 2.15;
const BGM_IN_DELAY = 0.65;
const BGM_MELODY_FADE = 0.5;
let bgmSilentAt = 0;
const bgmGains = new Map();
let bgmPauseTimer;
let bgmUnlocked = false;
let bgmCurrent = "";
let bgmEnabled = true;
const bgmToggle = document.getElementById("bgm-toggle");

try {
  bgmEnabled = localStorage.getItem("deepys-bgm") !== "0";
} catch {
  bgmEnabled = true;
}

function renderBgmToggle() {
  if (!bgmToggle) return;
  bgmToggle.setAttribute("aria-pressed", bgmEnabled ? "true" : "false");
  bgmToggle.setAttribute(
    "aria-label",
    bgmEnabled ? "BGMをオフにする" : "BGMをオンにする",
  );
}

function placeBgmToggle() {
  if (!bgmToggle) return;
  const onMain =
    homeScreen &&
    !homeScreen.hidden &&
    !homeScreen.classList.contains("story-mode");
  if (!onMain) {
    bgmToggle.style.removeProperty("top");
    bgmToggle.style.removeProperty("right");
    bgmToggle.style.removeProperty("bottom");
    bgmToggle.style.removeProperty("left");
    return;
  }
  const main = homeScreen.querySelector(".home-main");
  if (!main) return;
  const rect = main.getBoundingClientRect();
  const styles = getComputedStyle(main);
  const padTop = parseFloat(styles.paddingTop) || 0;
  const padLeft = parseFloat(styles.paddingLeft) || 0;
  bgmToggle.style.top = `${Math.max(rect.top, 0) + Math.max(padTop, 12)}px`;
  bgmToggle.style.left = `${Math.max(rect.left, 0) + Math.max(padLeft, 16)}px`;
  bgmToggle.style.right = "auto";
  bgmToggle.style.bottom = "auto";
}

window.addEventListener("resize", placeBgmToggle);

function desiredBgm() {
  if (!homeScreen.hidden) {
    if (undergroundView === "camera" || undergroundView === "diagnosis")
      return "scene";
    if (undergroundView === "story") {
      if (activeStoryId === "simpy" && simpyMelodyPlaying) return "none";
      if (activeStoryId === "chippy" && chippyGame && !chippyGame.hidden)
        return "story";
      if (activeStoryId === "nasupy" && nasupyPlaying) return "story";
      if (activeStoryId === "hitopy" && hitopyPlaying) return "story";
    }
  }
  return "ambient";
}

function previewBgm() {
  if (homeScreen.hidden) return "scene";
  if (undergroundView === "space") return "ambient";
  if (undergroundView === "story") {
    const track = desiredBgm();
    if (track !== "ambient") return track;
  }
  return "scene";
}

// 短いランプをつなぎ、途中で画面が変わっても現在の音量から滑らかに切り替える。
function fadeBgm(gain, target, now, delay, duration) {
  const from = gain.value;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(from, now);
  if (from === target) return;
  const start = now + delay;
  if (delay) gain.setValueAtTime(from, start);
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const eased = t * t * (3 - 2 * t);
    gain.linearRampToValueAtTime(
      from + (target - from) * eased,
      start + duration * t,
    );
  }
}

function stopBgm() {
  bgmSilentAt = 0;
  clearTimeout(bgmPauseTimer);
  bgmCurrent = "";
  for (const audio of Object.values(bgmTracks)) {
    audio.pause();
    const gain = bgmGains.get(audio);
    if (gain) {
      gain.cancelScheduledValues(0);
      gain.value = 0;
    } else {
      audio.volume = 0;
    }
  }
}

function syncPreviewBgm() {
  if (!bgmEnabled || document.hidden) {
    if (bgmCurrent) stopBgm();
    return;
  }
  if (!bgmUnlocked) return;
  const next = previewBgm();
  const incoming = bgmTracks[next];
  const ctx = simpyAudioContext();
  if (next === bgmCurrent) {
    if (incoming?.paused) incoming.play().catch(() => {});
    return;
  }

  clearTimeout(bgmPauseTimer);
  bgmCurrent = next;
  const now = ctx?.currentTime ?? 0;
  const fadeOut = incoming ? BGM_FADE_OUT : BGM_MELODY_FADE;
  const switching = [...bgmGains.values()].some((gain) => gain.value > 0);
  bgmSilentAt = !incoming && switching ? now + fadeOut : 0;
  for (const audio of Object.values(bgmTracks)) {
    const volume = audio === incoming ? BGM_VOLUME : 0;
    if (ctx) {
      let gain = bgmGains.get(audio);
      if (!gain) {
        const node = ctx.createGain();
        node.gain.value = 0;
        ctx
          .createMediaElementSource(audio)
          .connect(node)
          .connect(ctx.destination);
        audio.volume = 1;
        gain = node.gain;
        bgmGains.set(audio, gain);
      }
      const delay =
        switching && audio === incoming && gain.value === 0 ? BGM_IN_DELAY : 0;
      fadeBgm(
        gain,
        volume,
        now,
        delay,
        audio === incoming ? BGM_FADE_IN : fadeOut,
      );
    } else {
      audio.volume = volume;
    }
  }
  if (incoming?.paused) incoming.play().catch(() => {});
  bgmPauseTimer = setTimeout(() => {
    for (const audio of Object.values(bgmTracks)) {
      if (audio !== incoming) audio.pause();
    }
  }, fadeOut * 1000);
}

function syncBgm() {
  if (bgmPreview) return syncPreviewBgm();
  if (!bgmEnabled) {
    Object.values(bgmTracks).forEach((audio) => audio.pause());
    bgmCurrent = "";
    return;
  }
  if (!bgmUnlocked || document.hidden) return;
  const next = desiredBgm();
  if (next === bgmCurrent) {
    const current = bgmTracks[next];
    if (current?.paused) current.play().catch(() => {});
    return;
  }
  Object.entries(bgmTracks).forEach(([key, audio]) => {
    if (key !== next) audio.pause();
  });
  bgmCurrent = next;
  if (next === "none") return;
  bgmTracks[next].play().catch(() => {});
}

window.addEventListener("hashchange", () => {
  const preview = location.hash === "#bgm";
  if (bgmPreview === preview) return;
  stopBgm();
  bgmPreview = preview;
  // Web Audio に接続した音源は通常版に戻しても同じノードを使う。
  for (const audio of Object.values(bgmTracks)) {
    const gain = bgmGains.get(audio);
    if (gain) gain.value = preview ? 0 : 1;
    audio.volume = preview ? (gain ? 1 : 0) : BGM_VOLUME;
  }
  syncBgm();
});

document.addEventListener(
  "pointerdown",
  () => {
    bgmUnlocked = true;
  },
  { capture: true },
);
document.addEventListener("click", () => {
  syncBgm();
});
document.addEventListener("keydown", () => {
  bgmUnlocked = true;
  syncBgm();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (bgmPreview) return stopBgm();
    Object.values(bgmTracks).forEach((audio) => audio.pause());
    bgmCurrent = "";
    return;
  }
  syncBgm();
});

bgmToggle?.addEventListener("click", (event) => {
  event.stopPropagation();
  bgmUnlocked = true;
  const stillSilent =
    bgmEnabled &&
    bgmCurrent === "" &&
    Object.values(bgmTracks).every((audio) => audio.paused);
  if (!stillSilent) bgmEnabled = !bgmEnabled;
  try {
    localStorage.setItem("deepys-bgm", bgmEnabled ? "1" : "0");
  } catch {
    /* 保存できなくても、この画面のあいだは切り替わる */
  }
  renderBgmToggle();
  syncBgm();
});
renderBgmToggle();
placeBgmToggle();

const takePhotoButton = document.getElementById("take-photo");
const pausePhotoButton = document.getElementById("pause-photo");
const resetPhotoButton = document.getElementById("reset-photo");
const downloadPhotoLink = document.getElementById("download-photo");
const togglePhotoCornersButton = document.getElementById(
  "toggle-photo-corners",
);
const frameChoices = document.querySelectorAll(".frame-choice");
const frameImages = document.querySelectorAll("[data-frame-image]");
const PHOTO_COUNTDOWN_MS = 3000;
let cameraStream = null;
let cameraRequest = null;
let photoCountdownTimeout = null;
let photoCountdownDeadline = 0;
let photoCountdownRemaining = PHOTO_COUNTDOWN_MS;
// スマホの共有メニュー（写真に保存）に渡す、撮影した写真のファイル
let photoFile = null;
let selectedFrame = "frame-1";
let roundedPhotoCorners = false;
const photoSharing = setupPhotoSharing();

function updateCameraFrameOrientation() {
  const frameImage = document.querySelector(
    `[data-frame-image="${selectedFrame}"]`,
  );
  // 非表示のフレームが読み込み待ちなら、同じ画像のサムネイルを参照する。
  const image =
    frameImage?.naturalWidth > 0
      ? frameImage
      : document.querySelector(
          `.frame-choice[data-frame="${selectedFrame}"] img`,
        );
  if (!image?.naturalWidth || !image.naturalHeight) return;
  cameraViewContent.style.setProperty(
    "--camera-frame-ratio",
    String(image.naturalWidth / image.naturalHeight),
  );
}

document
  .querySelectorAll(".frame-choice img, [data-frame-image]")
  .forEach((image) => {
    image.addEventListener("load", updateCameraFrameOrientation);
  });
updateCameraFrameOrientation();

togglePhotoCornersButton.addEventListener("click", () => {
  roundedPhotoCorners = !roundedPhotoCorners;
  cameraStage.classList.toggle("is-rounded", roundedPhotoCorners);
  togglePhotoCornersButton.setAttribute(
    "aria-checked",
    String(roundedPhotoCorners),
  );
});

function resetPhotoResult() {
  photoSharing.reset();
  photoFile = null;
  cameraResult.hidden = true;
  cameraResult.removeAttribute("src");
  downloadPhotoLink.hidden = true;
  downloadPhotoLink.removeAttribute("href");
  if (itemRewardSource === "camera") hideStoryItemReward();
  setCameraMessage("", false);
}

// スマホ（タッチ操作の端末）では <a download> で保存できないことがある
// （特にiPhoneのホーム画面に追加したアプリ）。共有メニューを開いて「画像を保存」できるようにする。
// PCは今までどおり、リンクのダウンロードをそのまま使う。
downloadPhotoLink.addEventListener("click", async (event) => {
  if (!window.matchMedia("(pointer: coarse)").matches) return;
  event.preventDefault();
  if (photoFile && navigator.canShare?.({ files: [photoFile] })) {
    try {
      await navigator.share({ files: [photoFile] });
    } catch (error) {
      // 共有メニューを閉じただけ（AbortError）のときは何も出さない
      if (error.name !== "AbortError") {
        setCameraMessage("保存できませんでした。写真を長押しして保存してね。");
      }
    }
    return;
  }
  setCameraMessage(
    "お使いのスマホのバージョンでは保存ボタンが使えません。写真を長押しして保存してね。",
  );
});

function releaseCameraStream() {
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraVideo.hidden = true;
  cameraVideo.srcObject = null;
  cameraVideo.classList.remove("is-mirrored");
}

function stopCamera() {
  cameraRequest?.abort();
  cameraRequest = null;
  releaseCameraStream();
  clearPhotoCountdown();
  resetPhotoResult();
}

function setCameraMessage(message, visible = true) {
  cameraMessage.textContent = message;
  cameraMessage.hidden = !visible;
}

async function startCamera() {
  if (!window.isSecureContext || window.location.protocol === "file:") {
    setCameraMessage(
      "カメラを使うにはlocalhostまたはHTTPSでページを開いてね。index.htmlを直接開いた場合は利用できません。",
    );
    return false;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraMessage(
      "このブラウザーではカメラを利用できません。対応ブラウザーでページを開いてね。",
    );
    return false;
  }

  releaseCameraStream();
  const request = new AbortController();
  cameraRequest = request;
  takePhotoButton.disabled = true;
  setCameraMessage("カメラを起動しています…");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "user" },
    });
    if (request.signal.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return false;
    }
    cameraStream = stream;
    const facingMode = stream.getVideoTracks()[0]?.getSettings().facingMode;
    cameraVideo.classList.toggle(
      "is-mirrored",
      !facingMode || facingMode === "user",
    );
    cameraVideo.srcObject = stream;
    cameraVideo.hidden = false;
    await cameraVideo.play();
    return !request.signal.aborted;
  } catch (error) {
    if (request.signal.aborted) return false;
    releaseCameraStream();
    console.error("カメラを起動できませんでした:", error);
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      setCameraMessage(
        "カメラの許可が必要です。アドレスバー横、またはブラウザー設定でこのサイトのカメラを許可してね。",
      );
    } else if (
      error.name === "NotFoundError" ||
      error.name === "DevicesNotFoundError"
    ) {
      setCameraMessage(
        "カメラが見つかりません。カメラが接続されているか確認してね。",
      );
    } else if (
      error.name === "NotReadableError" ||
      error.name === "TrackStartError"
    ) {
      setCameraMessage(
        "カメラを別のアプリが使用中のようです。他のアプリを閉じてからもう一度試してね。",
      );
    } else {
      setCameraMessage(
        "カメラを起動できませんでした。ブラウザーとOSのカメラ許可を確認してね。",
      );
    }
    return false;
  } finally {
    if (cameraRequest === request) {
      cameraRequest = null;
      takePhotoButton.disabled = false;
    }
  }
}

frameChoices.forEach((choice) => {
  choice.addEventListener("click", () => {
    selectedFrame = choice.dataset.frame;
    frameChoices.forEach((button) => {
      const isSelected = button === choice;
      button.classList.toggle("active", isSelected);
      button.setAttribute("aria-pressed", String(isSelected));
    });
    frameImages.forEach((image) => {
      image.hidden = image.dataset.frameImage !== selectedFrame;
    });
    updateCameraFrameOrientation();

    if (!cameraResult.hidden) {
      resetPhotoResult();
      setCameraMessage("フレームを切り替えました。もう一度撮ってね！");
    }
  });
});

function showPhotoCountdown(seconds) {
  const value = String(seconds);
  if (cameraCountdown.textContent === value) return;
  cameraCountdown.classList.toggle("is-three", seconds === 3);
  cameraCountdown.textContent = value;
}

function clearPhotoCountdown() {
  window.clearTimeout(photoCountdownTimeout);
  photoCountdownTimeout = null;
  photoCountdownRemaining = PHOTO_COUNTDOWN_MS;
  showPhotoCountdown(PHOTO_COUNTDOWN_MS / 1000);
  takePhotoButton.disabled = Boolean(cameraRequest);
  pausePhotoButton.disabled = true;
}

function startPhotoCountdown() {
  setCameraMessage("", false);
  photoCountdownDeadline = performance.now() + photoCountdownRemaining;
  takePhotoButton.disabled = true;
  pausePhotoButton.disabled = false;

  function updateCountdown() {
    const remaining = photoCountdownDeadline - performance.now();
    if (remaining <= 0) {
      clearPhotoCountdown();
      capturePhoto();
      return;
    }

    const secondsLeft = Math.ceil(remaining / 1000);
    showPhotoCountdown(secondsLeft);
    const nextSecond = remaining - (secondsLeft - 1) * 1000;
    photoCountdownTimeout = window.setTimeout(
      updateCountdown,
      Math.ceil(nextSecond),
    );
  }

  updateCountdown();
}

takePhotoButton.addEventListener("click", async () => {
  primeCameraShutter();
  resetPhotoResult();
  if (!cameraStream?.active && !(await startCamera())) return;
  startPhotoCountdown();
});

pausePhotoButton.addEventListener("click", () => {
  window.clearTimeout(photoCountdownTimeout);
  photoCountdownTimeout = null;
  photoCountdownRemaining = Math.max(
    1,
    photoCountdownDeadline - performance.now(),
  );
  takePhotoButton.disabled = false;
  pausePhotoButton.disabled = true;
});

resetPhotoButton.addEventListener("click", () => {
  if (cameraRequest) {
    stopCamera();
    return;
  }
  clearPhotoCountdown();
  resetPhotoResult();
});

async function capturePhoto() {
  if (
    cameraViewContent.hidden ||
    !cameraStream?.active ||
    !cameraVideo.videoWidth ||
    !cameraVideo.videoHeight
  ) {
    return;
  }
  const selectedImage = document.querySelector(
    `[data-frame-image="${selectedFrame}"]`,
  );
  if (!selectedImage?.complete || !selectedImage.naturalWidth) {
    setCameraMessage(
      selectedImage?.complete
        ? "フレームを読み込めませんでした。ページを開き直してね。"
        : "フレームを読み込んでいます。少し待ってから、もう一度撮ってね。",
    );
    return;
  }
  const canvas = document.createElement("canvas");
  const isLandscape = selectedImage.naturalWidth > selectedImage.naturalHeight;
  canvas.width = isLandscape ? 1440 : 960;
  canvas.height = Math.round(
    (canvas.width * selectedImage.naturalHeight) / selectedImage.naturalWidth,
  );
  const context = canvas.getContext("2d");

  if (roundedPhotoCorners) {
    const cornerRadius = Math.min(canvas.width, canvas.height) * 0.055;
    context.beginPath();
    context.roundRect(0, 0, canvas.width, canvas.height, cornerRadius);
    context.clip();
  }

  // プレビューと同じく cover で中央を切り抜いて撮影する。
  const sourceRatio = cameraVideo.videoWidth / cameraVideo.videoHeight;
  const targetRatio = canvas.width / canvas.height;
  let sx = 0;
  let sy = 0;
  let sw = cameraVideo.videoWidth;
  let sh = cameraVideo.videoHeight;
  if (sourceRatio > targetRatio) {
    sw = cameraVideo.videoHeight * targetRatio;
    sx = (cameraVideo.videoWidth - sw) / 2;
  } else {
    sh = cameraVideo.videoWidth / targetRatio;
    sy = (cameraVideo.videoHeight - sh) / 2;
  }

  context.save();
  if (cameraVideo.classList.contains("is-mirrored")) {
    context.translate(canvas.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(
    cameraVideo,
    sx,
    sy,
    sw,
    sh,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  context.restore();

  playShutterSound();
  context.drawImage(selectedImage, 0, 0, canvas.width, canvas.height);
  cameraResult.src = canvas.toDataURL("image/png");
  downloadPhotoLink.href = cameraResult.src;
  // 共有メニューはボタンを押した瞬間に開く必要があるので、ファイルは先に作っておく
  photoFile = null;
  canvas.toBlob((blob) => {
    if (blob)
      photoFile = new File([blob], "deepys-photo.png", { type: "image/png" });
  }, "image/png");
  cameraResult.hidden = false;
  downloadPhotoLink.hidden = false;
  recordZukanDiscovery("photoTaken");
  setCameraMessage("", false);
  photoSharing.show(cameraResult.src, canvas);
  queueActivityReward("camera");
}

// ユーザー情報を右上バー・私の家・プロフィールに反映
function renderUserData(data) {
  currentUserData = withSavedFriendship({ ...currentUserData, ...data });

  // 右上ステータスバー
  if (topbarAvatar) {
    renderAvatar(topbarAvatar, currentUserData, 28);
  }
  if (homeNickname) {
    homeNickname.textContent = `${currentUserData.nickname || "ゲスト"}さん`;
  }
  syncFriendshipPill();

  space.renderProfile(currentUserData);
}

// リアルタイムオンライン人数
function isUserOnline(user, now) {
  return (
    user?.isOnline === true &&
    typeof user.lastActiveMs === "number" &&
    now - user.lastActiveMs < ONLINE_TIMEOUT_MS
  );
}

function recalculateOnlineCount() {
  const now = Date.now();
  const count = latestUsersDocs.filter((user) =>
    isUserOnline(user, now),
  ).length;

  space.updateResidentPresence(now);

  updateTopbarText(
    onlineCountEl,
    `${Math.max(count, currentUserId ? 1 : 0)}人`,
  );
}

async function sendPresenceHeartbeat(isOnline = true) {
  if (!progressCanBeSaved()) return;
  try {
    const userRef = doc(db, "users", currentUserId);
    await setDoc(
      userRef,
      {
        isOnline: isOnline,
        lastActiveMs: Date.now(),
      },
      { merge: true },
    );
  } catch (error) {
    console.warn("オンライン状態の更新に失敗:", error);
  }
}

function startOnlinePresence() {
  sendPresenceHeartbeat(true);

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    sendPresenceHeartbeat(true);
    recalculateOnlineCount();
  }, 30 * 1000);

  if (!unsubscribeOnlineUsers) {
    unsubscribeOnlineUsers = onSnapshot(
      collection(db, "users"),
      (snapshot) => {
        latestUsersDocs = [];
        snapshot.forEach((docSnap) => {
          latestUsersDocs.push({ id: docSnap.id, ...docSnap.data() });
        });
        space.renderResidents(latestUsersDocs);
        recalculateOnlineCount();
        publishRhythmRanking();
      },
      (error) => {
        console.warn("オンライン人数の取得に失敗:", error);
        updateTopbarText(onlineCountEl, "1人");
        melodyRankError = "みんなの記録を読み込めなかったよ。";
        renderMelodyRanking();
      },
    );
  }
}

function endBrowserSession() {
  const user = auth.currentUser;
  const uid = currentUserId;
  const registered = Boolean(user && !user.isAnonymous && uid);
  if (registered) {
    setDoc(
      doc(db, "users", uid),
      { isOnline: false, lastActiveMs: Date.now() },
      { merge: true },
    ).catch(() => {});
  }
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

window.addEventListener("pagehide", () => {
  clearPhotoCountdown();
  endBrowserSession();
});

window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  const user = auth.currentUser;
  if (user && user.uid === currentUserId && !homeScreen.hidden) {
    returningFromSindan();
    startOnlinePresence();
  } else {
    restoreAccountSession();
  }
});

// ホーム画面入場時の共通初期化
function requestedDiagnosisView() {
  if (new URLSearchParams(location.search).get("view") !== "diagnosis")
    return false;
  const url = new URL(location.href);
  url.searchParams.delete("view");
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  return true;
}

function enterHomeWithUser(uid, userData) {
  if (uid !== currentUserId) space.closeProfileEdit();
  currentUserId = uid;
  renderUserData(userData || {});
  restoreFriendshipBadges();
  space.prepareEntry(latestUsersDocs);
  switchUndergroundView(requestedDiagnosisView() ? "diagnosis" : "home");
  showScreen(homeScreen);
  // 画面を出してから通信を始める。人数と掲示板の取得で最初の表示を止めない
  requestAnimationFrame(() => {
    if (currentUserId !== uid || homeScreen.hidden) return;
    startOnlinePresence();
    space.startBoard();
    space.startMail();
  });
}

const space = createSpaceView({
  view: spaceViewContent,
  openSpace: () => switchUndergroundView("space"),
  getSession: () => ({
    uid: currentUserId,
    version: sessionVersion,
    user: auth.currentUser,
    data: currentUserData,
    canSave: progressCanBeSaved(),
  }),
  isUserOnline,
  onSpaceProgressChange(fields) {
    progressRevision += 1;
    currentUserData = { ...currentUserData, ...fields };
    if (pendingGuestDocData)
      pendingGuestDocData = { ...pendingGuestDocData, ...fields };
    if (progressCanBeSaved()) writeProfileCache(currentUserId, currentUserData);
  },
  onProfileChange(fields) {
    const nicknameChanged = currentUserData.nickname !== fields.nickname;
    renderUserData(fields);
    if (!progressCanBeSaved()) return;
    if (pendingGuestDocData)
      pendingGuestDocData = { ...pendingGuestDocData, ...fields };
    writeProfileCache(currentUserId, currentUserData);
    if (!nicknameChanged) return;
    updateProfile(auth.currentUser, { displayName: fields.nickname }).catch(
      () => {},
    );
    touchMelodyProfile();
  },
  onFriendshipChange: (delta) => applyFriendshipDelta(delta, { preview: true }),
});

const storyItemReward = document.getElementById("story-item-reward");
const storyItemRewardBubble = document.getElementById(
  "story-item-reward-bubble",
);
const storyItemRewardCharacter = document.getElementById(
  "story-item-reward-character",
);
const storyItemRewardItem = document.getElementById("story-item-reward-item");
const storyItemRewardName = document.getElementById("story-item-reward-name");
const storyItemRewardPercent = document.getElementById(
  "story-item-reward-percent",
);
const storyItemRewardStatus = document.getElementById(
  "story-item-reward-status",
);
const storyItemRewardClose = document.getElementById("story-item-reward-close");
let storyRewardCloseAction = null;
let itemRewardSource = null;
let activityRewardToken = 0;
const storyRewardPending = new Set();
const ACTIVITY_ITEM_HOSTS = {
  camera: {
    character: "./images/stappy-icon.webp",
    bubbleImage: "./images/stappy-hukidasi.webp",
    bubbleAlt: "ガチオモイデ！",
  },
  diagnosis: {
    character: "./地底人診断素材/sindan-zarpy.webp",
    bubbleImage: "./images/zarpy-hukidasi.webp",
    bubbleAlt: "グットウェーブ！",
  },
};

function isStoryItemRewardOpen() {
  return Boolean(storyItemReward && !storyItemReward.hidden);
}

function storyRewardClaimed(storyKey) {
  return Boolean(currentUserData?.storyRewardsClaimed?.[storyKey]);
}

function hideStoryItemReward() {
  storyRewardCloseAction = null;
  itemRewardSource = null;
  homeScreen?.classList.remove("is-story-reward", "is-activity-reward");
  storyItemReward?.classList.remove("is-item-only");
  storyItemRewardClose?.setAttribute(
    "aria-label",
    "OK、閉じてストーリーを終える",
  );
  if (storyItemReward) storyItemReward.hidden = true;
  document.getElementById("activity-claim-total")?.close();
}

function closeStoryItemReward() {
  const endStory = storyRewardCloseAction;
  hideStoryItemReward();
  endStory?.();
}

function showItemReward({
  bubbleImage,
  bubbleAlt,
  character,
  image,
  name,
  showFriendship,
  onClose,
  source,
}) {
  if (!storyItemReward) return false;
  loadAssetGroup("reward");
  if (storyItemRewardBubble) {
    storyItemRewardBubble.src = bubbleImage;
    storyItemRewardBubble.alt = bubbleAlt || "";
  }
  if (storyItemRewardCharacter) {
    storyItemRewardCharacter.src = character;
    storyItemRewardCharacter.alt = "";
  }
  if (storyItemRewardItem) {
    storyItemRewardItem.src = image;
    storyItemRewardItem.alt = "";
  }
  if (storyItemRewardName)
    storyItemRewardName.textContent = `${name}をゲット！`;
  if (showFriendship && storyItemRewardPercent) {
    storyItemRewardPercent.textContent = `${STORY_FRIENDSHIP_REWARD}%`;
  }
  if (storyItemRewardStatus) storyItemRewardStatus.textContent = "";
  storyItemReward.classList.toggle("is-item-only", !showFriendship);
  storyItemRewardClose?.setAttribute(
    "aria-label",
    showFriendship ? "OK、閉じてストーリーを終える" : "OK、閉じる",
  );
  storyRewardCloseAction = onClose;
  itemRewardSource = source;
  homeScreen?.classList.add("is-story-reward");
  homeScreen?.classList.toggle("is-activity-reward", !showFriendship);
  storyItemReward.hidden = false;
  storyItemRewardClose?.focus();
  return true;
}

function queueActivityReward(source) {
  const host = ACTIVITY_ITEM_HOSTS[source];
  const item = space.rollRandomItem?.(source);
  if (!host || !item) return false;
  pendingActivityItems.push({
    source,
    id: item.id,
    name: item.name,
    image: item.image,
  });
  savePendingActivityItems();
  renderActivityClaim();
  return true;
}

function showActivityClaimNote(message) {
  const note = document.getElementById("activity-claim-note");
  if (!note) return;
  note.textContent = message;
  note.hidden = false;
  placeCameraActivityClaim();
  window.clearTimeout(activityClaimNoteTimer);
  activityClaimNoteTimer = window.setTimeout(() => {
    note.hidden = true;
  }, 1800);
}

function openActivityTotal(items) {
  const dialog = document.getElementById("activity-claim-total");
  const number = document.getElementById("activity-claim-total-number");
  const list = document.getElementById("activity-claim-total-list");
  if (!dialog || !number || !list) return;
  const groups = new Map();
  items.forEach((item) => {
    const group = groups.get(item.id) || { ...item, count: 0 };
    group.count += 1;
    groups.set(item.id, group);
  });
  number.textContent = String(items.length);
  list.replaceChildren(
    ...[...groups.values()].map((item) => {
      const row = document.createElement("li");
      const image = document.createElement("img");
      image.src = item.image;
      image.alt = "";
      const name = document.createElement("span");
      name.textContent = item.name;
      const count = document.createElement("strong");
      count.textContent = `×${item.count}`;
      row.append(image, name, count);
      return row;
    }),
  );
  if (!dialog.open) dialog.show();
}

function claimActivityRewards() {
  if (!pendingActivityItems.length) {
    showActivityClaimNote("まだアイテムはないよ");
    return;
  }
  if (isStoryItemRewardOpen()) return;
  const items = pendingActivityItems.slice();
  pendingActivityItems = [];
  savePendingActivityItems();
  renderActivityClaim();
  const latest = items[items.length - 1];
  const host = ACTIVITY_ITEM_HOSTS[latest.source];
  const token = ++activityRewardToken;
  const opened = showItemReward({
    bubbleImage: host.bubbleImage,
    bubbleAlt: host.bubbleAlt,
    character: host.character,
    image: latest.image,
    name: latest.name,
    showFriendship: false,
    onClose:
      latest.source === "camera"
        ? () => {
            if (!downloadPhotoLink.hidden) {
              downloadPhotoLink.focus({ preventScroll: true });
            }
          }
        : null,
    source: latest.source,
  });
  if (!opened) {
    pendingActivityItems = items.concat(pendingActivityItems);
    savePendingActivityItems();
    renderActivityClaim();
    return;
  }
  if (items.length > 1) openActivityTotal(items);
  if (storyItemRewardStatus) {
    storyItemRewardStatus.textContent = "アイテムボックスに保存中…";
  }
  const finish = (savedToBox) => {
    if (
      token !== activityRewardToken ||
      itemRewardSource !== latest.source ||
      !isStoryItemRewardOpen() ||
      !storyItemRewardStatus
    ) {
      return;
    }
    storyItemRewardStatus.textContent = savedToBox
      ? "アイテムボックスに入ったよ。"
      : "アイテムを保存できませんでした。接続を確認して、もう一度遊んでね。";
  };
  const restore = () => {
    pendingActivityItems = items.concat(pendingActivityItems);
    savePendingActivityItems();
    renderActivityClaim();
    finish(false);
  };
  space.saveItems(items).then(
    (savedToBox) => {
      if (!savedToBox) {
        restore();
        return;
      }
      finish(true);
    },
    (error) => {
      console.error("アイテムの保存エラー:", error);
      restore();
    },
  );
}

document
  .getElementById("activity-claim")
  ?.addEventListener("click", claimActivityRewards);
document
  .getElementById("activity-claim-total-close")
  ?.addEventListener("click", () => {
    document.getElementById("activity-claim-total")?.close();
  });
renderActivityClaim();

function presentActivityReward(source) {
  const host = ACTIVITY_ITEM_HOSTS[source];
  if (!host || (isStoryItemRewardOpen() && itemRewardSource === "story"))
    return false;
  const rolled = space.awardRandomItem?.(source);
  if (!rolled?.item) return false;
  if (isStoryItemRewardOpen()) hideStoryItemReward();
  const { item, saved } = rolled;
  const token = ++activityRewardToken;
  const opened = showItemReward({
    bubbleImage: host.bubbleImage,
    bubbleAlt: host.bubbleAlt,
    character: host.character,
    image: item.image,
    name: item.name,
    showFriendship: false,
    source,
  });
  if (!opened) return false;
  if (storyItemRewardStatus) {
    storyItemRewardStatus.textContent = "アイテムボックスに保存中…";
  }
  const finish = (savedToBox) => {
    if (
      token !== activityRewardToken ||
      itemRewardSource !== source ||
      !isStoryItemRewardOpen() ||
      !storyItemRewardStatus
    ) {
      return;
    }
    storyItemRewardStatus.textContent = savedToBox
      ? "アイテムボックスに入ったよ。"
      : "アイテムを保存できませんでした。接続を確認して、もう一度遊んでね。";
  };
  Promise.resolve(saved).then(finish, (error) => {
    console.error("アイテムの保存エラー:", error);
    finish(false);
  });
  return true;
}

function presentStoryReward(storyKey, endStory) {
  const reward = STORY_CLEAR_REWARDS[storyKey];
  if (
    !reward ||
    !storyItemReward ||
    storyRewardClaimed(storyKey) ||
    storyRewardPending.has(storyKey)
  ) {
    return false;
  }
  storyRewardPending.add(storyKey);
  const opened = showItemReward({
    bubbleImage: reward.bubbleImage,
    bubbleAlt: reward.bubbleAlt,
    character: reward.character,
    image: reward.image,
    name: reward.name,
    showFriendship: true,
    onClose: endStory,
    source: "story",
  });
  if (!opened) {
    storyRewardPending.delete(storyKey);
    return false;
  }
  space.awardStoryItem(storyKey).then(
    (saved) => {
      storyRewardPending.delete(storyKey);
      if (
        !saved &&
        storyItemRewardStatus &&
        itemRewardSource === "story" &&
        isStoryItemRewardOpen()
      ) {
        storyItemRewardStatus.textContent =
          "アイテムを保存できませんでした。接続を確認して、もう一度遊んでね。";
      }
    },
    (error) => {
      storyRewardPending.delete(storyKey);
      console.error("ストーリー報酬の保存エラー:", error);
      if (
        storyItemRewardStatus &&
        itemRewardSource === "story" &&
        isStoryItemRewardOpen()
      ) {
        storyItemRewardStatus.textContent =
          "アイテムを保存できませんでした。接続を確認して、もう一度遊んでね。";
      }
    },
  );
  return true;
}

storyItemRewardClose?.addEventListener("click", (event) => {
  event.stopPropagation();
  closeStoryItemReward();
});
document.querySelectorAll(".chippy-story-back").forEach((button) => {
  button.addEventListener(
    "click",
    (event) => {
      if (!isStoryItemRewardOpen()) return;
      event.stopPropagation();
      closeStoryItemReward();
    },
    true,
  );
});
storyItemReward?.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  closeStoryItemReward();
});

function returningFromSindan() {
  let skip = window.__deepysSkipDescent === true;
  try {
    if (
      sessionStorage.getItem("deepys-from-sindan") === "1" ||
      sessionStorage.getItem("deepys-skip-descent") === "1"
    ) {
      skip = true;
    }
    sessionStorage.removeItem("deepys-from-sindan");
    sessionStorage.removeItem("deepys-skip-descent");
  } catch {
    /* 保存が読めないときは、URL の印だけを見る。 */
  }
  if (new URLSearchParams(location.search).get("from") === "sindan") {
    skip = true;
    const url = new URL(location.href);
    url.searchParams.delete("from");
    history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }
  window.__deepysSkipDescent = false;
  return skip;
}

async function restoreAccountSession() {
  await authReady;
  const user = auth.currentUser;
  const skipDescent = returningFromSindan();
  if (!user || user.isAnonymous) {
    cancelDescent();
    openRequestedEntry();
    return;
  }
  if (skipDescent) {
    cancelDescent();
    const version = sessionVersion;
    const profile = await loadAccountProfile(user);
    if (version !== sessionVersion || auth.currentUser?.uid !== user.uid)
      return;
    currentUserData = createBlankUserData();
    rememberAndEnter(user, profile);
    return;
  }
  const token = beginDescent();
  const version = sessionVersion;
  try {
    const [profile] = await Promise.all([
      loadAccountProfile(user),
      waitForDescent(),
    ]);
    if (
      token !== descentGeneration ||
      version !== sessionVersion ||
      auth.currentUser?.uid !== user.uid
    ) {
      if (token === descentGeneration) cancelDescent();
      return;
    }
    currentUserData = createBlankUserData();
    rememberAndEnter(user, profile);
    await finishDescent();
  } catch (error) {
    if (token === descentGeneration) cancelDescent();
    throw error;
  }
}

function googleAuthMessage(text) {
  document.querySelectorAll(".google-auth-message").forEach((element) => {
    element.textContent = text;
  });
}

async function signInWithGoogle() {
  const buttons = document.querySelectorAll("[data-google-login]");
  buttons.forEach((button) => {
    button.disabled = true;
  });
  googleAuthMessage("Google に接続しています…");
  const version = ++sessionVersion;
  try {
    await authReady;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: "select_account" });
    let result;
    let guestProfile = null;
    if (auth.currentUser?.isAnonymous) {
      const progress = { ...currentUserData };
      try {
        result = await linkWithPopup(auth.currentUser, provider);
        guestProfile = progress;
      } catch (error) {
        // An existing Google account keeps its own saved home and progress.
        if (error.code !== "auth/credential-already-in-use") throw error;
        const credential = GoogleAuthProvider.credentialFromError(error);
        if (!credential) throw error;
        result = await signInWithCredential(auth, credential);
      }
    } else {
      result = await signInWithPopup(auth, provider);
    }
    const user = result.user;
    const snapshot = await getDoc(doc(db, "users", user.uid));
    if (version !== sessionVersion || auth.currentUser?.uid !== user.uid)
      return;
    const saved = snapshot.exists() ? snapshot.data() : null;
    const guestAvatar = guestProfile && {
      avatar: avatarPresetKey(guestProfile.avatar),
      avatarImage: guestProfile.avatarImage ?? null,
    };
    const profile = {
      ...createBlankUserData(),
      ...(saved || guestProfile || {}),
      ...guestAvatar,
      nickname:
        savedNickname(saved) ||
        savedNickname(guestProfile) ||
        user.displayName ||
        "地底の住人",
    };
    if (!snapshot.exists()) {
      await setDoc(
        doc(db, "users", user.uid),
        {
          ...profile,
          spaceHouses: normalizeSpaceHouses(profile.spaceHouses),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else if (
      guestAvatar &&
      (guestAvatar.avatar !== saved.avatar ||
        guestAvatar.avatarImage !== (saved.avatarImage ?? null))
    ) {
      await setDoc(doc(db, "users", user.uid), guestAvatar, { merge: true });
    }
    if (version !== sessionVersion || auth.currentUser?.uid !== user.uid)
      return;
    guestUserPromise = null;
    profilePrefetch = null;
    profilePrefetchUid = null;
    currentUserData = createBlankUserData();
    registerModal.hidden = true;
    await enterAfterLogin(user, profile);
    googleAuthMessage("");
  } catch (error) {
    console.warn("Google ログインに失敗:", error);
    const messages = {
      "auth/popup-closed-by-user":
        "ログインをキャンセルしました。もう一度試せます。",
      "auth/cancelled-popup-request":
        "別のログイン画面が開いています。そちらで続けてね。",
      "auth/popup-blocked":
        "ポップアップを許可してから、もう一度 Google ログインを押してね。",
      "auth/operation-not-allowed":
        "Google ログインの設定がまだ有効になっていません。管理者は Firebase の Authentication で Google を有効にしてください。",
      "auth/unauthorized-domain":
        "このサイトのドメインが未登録です。Firebase の Authentication → 設定 → 承認済みドメインに追加してください。",
      "auth/account-exists-with-different-credential":
        "このメールのアカウントがすでにあります。メールとパスワードでログインしてください。",
      "auth/network-request-failed":
        "通信できませんでした。接続を確認して、もう一度試してね。",
    };
    googleAuthMessage(
      messages[error.code] ||
        "ログインを完了できませんでした。もう一度試してね。",
    );
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
}

document.querySelectorAll("[data-google-login]").forEach((button) => {
  button.addEventListener("click", signInWithGoogle);
});

// Other tabs may log out this account; stop showing its private local state too.
onAuthStateChanged(auth, (user) => {
  if (!user && currentUserId) {
    sessionVersion += 1;
    stopCamera();
    clearProfileCache();
    resetPlayMemory();
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    returnToTop();
  }
});

restoreAccountSession().catch((error) => {
  console.warn("ログイン状態の復元に失敗:", error);
  showScreen(firstView);
  cancelDescent();
  googleAuthMessage(
    "接続を確認してください。ログイン状態の読み込みを再試行できます。",
  );
});

// フレーム付き写真の共有
// 写真の共有専用。RESTを使い、オフライン時にアップロードを保留しない。

const photoShareOptions = db.app.options;
const photoShareEndpoint = `https://firestore.googleapis.com/v1/projects/${photoShareOptions.projectId}/databases/(default)/documents/photoShares`;
const MAX_DATA_URL_LENGTH = 900000;
const SHARE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const PHOTO_DATA = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

// 古いiPhoneには AbortSignal.any / AbortSignal.timeout がないので、同じ動きを自前で用意する
function timeoutSignal(ms) {
  if (AbortSignal.timeout) return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(
    () => controller.abort(new DOMException("Timeout", "TimeoutError")),
    ms,
  );
  return controller.signal;
}

function anySignal(signals) {
  if (AbortSignal.any) return AbortSignal.any(signals);
  const controller = new AbortController();
  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener("abort", () => controller.abort(signal.reason), {
      once: true,
    });
  }
  return controller.signal;
}

async function requestSharedPhoto(url, init) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: anySignal([init.signal, timeoutSignal(20000)]),
  });
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(
      body.error?.message || "写真を取得できませんでした。",
    );
    error.code = body.error?.status;
    throw error;
  }
  return body;
}

// このブラウザがWebPを作れるかを1回だけ調べる（iPhoneのSafariは作れない）
const canEncodeWebp = (() => {
  const test = document.createElement("canvas");
  test.width = test.height = 1;
  return test.toDataURL("image/webp").startsWith("data:image/webp");
})();

async function prepareSharedPhoto(source, sourceCanvas) {
  if (source.length <= MAX_DATA_URL_LENGTH && PHOTO_DATA.test(source))
    return source;
  // 撮影したキャンバスがあれば、それをそのまま使う。
  // Safariでは、data URLから作った画像を何度も描き直すと、途中から何も描かれず
  // 真っ白になることがあるため、画像の読み直しはキャンバスがないときだけにする。
  let drawSource = sourceCanvas;
  if (!drawSource) {
    const image = new Image();
    image.src = source;
    await image.decode();
    drawSource = image;
  }
  const sourceWidth = drawSource.naturalWidth || drawSource.width;
  const sourceHeight = drawSource.naturalHeight || drawSource.height;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  // WebPは角丸写真の透明部分も保持する。元のPNGダウンロードは変更しない。
  // WebPを作れないブラウザ（iPhone）では、最初からJPEGで小さくする。
  const types = canEncodeWebp ? ["image/webp", "image/jpeg"] : ["image/jpeg"];
  for (const type of types) {
    for (const scale of [1, 0.8, 0.6]) {
      canvas.width = Math.round(sourceWidth * scale);
      canvas.height = Math.round(sourceHeight * scale);
      if (type === "image/jpeg") {
        // JPEGは透明にできないので、角丸の外側は白で塗る
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      context.drawImage(drawSource, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.94, 0.85, 0.75]) {
        const data = canvas.toDataURL(type, quality);
        // 頼んだ形式で作れたかも確かめる（作れないとPNGが返ってくる）
        if (
          data.startsWith(`data:${type};`) &&
          data.length <= MAX_DATA_URL_LENGTH &&
          PHOTO_DATA.test(data)
        )
          return data;
      }
    }
  }
  throw new Error(
    "写真のサイズを小さくできませんでした。ダウンロードで保存してね。",
  );
}

async function createPhotoShare(source, signal, sourceCanvas) {
  const user = auth.currentUser;
  if (!user) throw new Error("通信を確認して、もう一度試してね。");
  const dataUrl = await prepareSharedPhoto(source, sourceCanvas);
  const token = await user.getIdToken();
  signal.throwIfAborted();
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const expiresAt = new Date(Date.now() + SHARE_LIFETIME_MS);
  await requestSharedPhoto(
    `${photoShareEndpoint}?documentId=${id}&key=${photoShareOptions.apiKey}`,
    {
      method: "POST",
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        fields: {
          ownerUid: { stringValue: user.uid },
          dataUrl: { stringValue: dataUrl },
          expiresAt: { timestampValue: expiresAt.toISOString() },
        },
      }),
    },
  );
  return id;
}

function setupPhotoSharing() {
  const panel = document.getElementById("photo-share-panel");
  const closeButton = document.getElementById("close-photo-share");
  const status = document.getElementById("photo-share-status");
  const qr = document.getElementById("photo-share-qr");
  const link = document.getElementById("photo-share-link");
  let upload = null;

  function reset() {
    upload?.abort();
    upload = null;
    panel.hidden = true;
    status.textContent = "";
    qr.removeAttribute("src");
    link.hidden = true;
    link.removeAttribute("href");
  }

  closeButton.addEventListener("click", () => {
    reset();
    downloadPhotoLink.focus({ preventScroll: true });
  });

  async function show(source, sourceCanvas) {
    reset();
    panel.hidden = false;
    if (["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
      status.textContent = "この環境ではQRコードを作れません。";
      return;
    }
    status.textContent = "QRコードを作成中…";
    upload = new AbortController();
    const { signal } = upload;
    try {
      const { default: qrcode } =
        await import("https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/dist/qrcode.mjs");
      if (signal.aborted) return;
      const id = await createPhotoShare(source, signal, sourceCanvas);
      if (signal.aborted) return;
      const url = new URL("/api/photo", location.origin);
      url.searchParams.set("id", id);
      const code = qrcode(0, "M");
      code.addData(url.href, "Byte");
      code.make();
      qr.src = code.createDataURL(4, 16);
      link.href = url.href;
      link.hidden = false;
      status.textContent = "QRコードができました。";
    } catch (error) {
      if (signal.aborted) return;
      console.error("写真の共有に失敗:", error);
      status.textContent =
        "QRコードを作れませんでした。写真はダウンロードできます。";
    } finally {
      if (upload?.signal === signal) upload = null;
    }
  }

  return { reset, show };
}
