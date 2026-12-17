import { db } from "./firebase.js";
import {
  addDoc, collection, deleteDoc, doc, increment, onSnapshot, orderBy, query, serverTimestamp, writeBatch,
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js";

const stages = ["タネ", "メ", "ハナ", "ミ"];
const pictures = ["seed", "sprout", "flower", "fruit"];
const stageImage = (index) => `<img src="./images/culture/${pictures[index]}.png" alt="">`;

export function createCulturePlaza(view, getSession, getNpcBoardReply) {
  const dialog = view.querySelector("#culture-dialog");
  const browser = dialog.querySelector("#culture-browser");
  const form = dialog.querySelector("form");
  const tabs = browser.querySelectorAll(".culture-actions [aria-pressed]");
  const toast = dialog.querySelector(".culture-toast");
  const list = browser.querySelector(".culture-list");
  const record = view.querySelector("#culture-record");
  const toggle = view.querySelector("#toggle-culture-record");

  const cultures = collection(db, "spaceCultures");
  const submit = form.querySelector('[type="submit"]');
  const subscriptions = [];
  const pending = new Set();
  const isRipe = (item) => item.count >= 30;
  let items = [];
  let likes = new Set();
  let houses, gifts, answers, replies;
  let loaded = false;
  let likesLoaded = false;
  let failed = false;
  let ripe = false;
  let canDelete = false;
  let session;

  let toastTimer;
  function clearToast() {
    clearTimeout(toastTimer);
    toast.textContent = "";
    toast.classList.remove("is-celebration");
  }

  function showToast(message, celebration = false) {
    if (!dialog.open) return;
    clearTimeout(toastTimer);
    toast.classList.toggle("is-celebration", celebration);
    toast.textContent = message;
    toastTimer = setTimeout(clearToast, celebration ? 4000 : 3200);
  }
  dialog.addEventListener("close", clearToast);

  function renderRecord() {
    const metrics = [
      ["種族を越えた交流", answers == null || replies == null ? null : answers + replies, "回", "emotions/emotion-icon01.webp"],
      ["贈り合ったプレゼント", gifts, "個", "culture/gift-heart.png"],
      ["生まれた居場所", houses, "軒", "house-tool-choose.webp"],
      ["まかれた文化のタネ", loaded ? items.length : null, "個", "culture/sprout.png"],
      ["文化への共感", loaded ? items.reduce((sum, item) => sum + item.count, 0) : null, "回", "culture/clover.svg"],
      ["誕生した文化", loaded ? items.filter(isRipe).length : null, "種類", "culture/fruit.png"],
    ];
    record.querySelector("dl").innerHTML = metrics.map(([label, value, unit, icon]) =>
      `<div><dt>${label}</dt><dd><img src="./images/${icon}" alt="">${value ?? "—"}<small>${unit}</small></dd></div>`
    ).join("");
  }

  toggle.addEventListener("click", () => {
    record.hidden = !record.hidden;
    toggle.setAttribute("aria-expanded", String(!record.hidden));
    toggle.querySelector(".board-more-label").textContent = record.hidden ? "もっと見る" : "閉じる";
  });

  browser.querySelector(".culture-stages").innerHTML = stages.map((stage, index) =>
    `<div>${stageImage(index)}${stage}<br>${index * 10}人〜</div>`
  ).join("");

  function card(item) {
    const liked = likes.has(item.id);
    const stage = Math.min(3, Math.floor(item.count / 10));
    const article = document.createElement("article");
    article.innerHTML = `
      <header>${stageImage(stage)}<div><small>文化の${stages[stage]}</small><h3></h3></div></header>
      <p></p>
      <small>${isRipe(item) ? "文化として認定" : `次の成長まで <strong>${10 - item.count % 10}</strong>人`}</small>
      <progress max="30" value="${Math.min(30, item.count)}" aria-label="文化の成長"></progress>
      <footer><span>${item.count}人が${isRipe(item) ? "共感" : "育成中"}</span><button type="button" aria-pressed="${liked}"><img src="./images/culture/clover.svg" alt="">${liked ? "共感を取り消す" : isRipe(item) ? "共感する" : "一緒に育てる"}</button></footer>`;
    article.querySelector("h3").textContent = item.name;
    article.querySelector("p").textContent = item.description;
    const like = article.querySelector("button");
    like.disabled = !likesLoaded || pending.has(item.id);
    like.addEventListener("click", async () => {
      const current = session;
      if (!current || pending.has(item.id) || likes.has(item.id) !== liked) return;
      pending.add(item.id);
      like.disabled = true;
      const batch = writeBatch(db);
      const vote = doc(db, "users", current.uid, "cultureLikes", item.id);
      if (liked) batch.delete(vote);
      else batch.set(vote, { createdAt: serverTimestamp() });
      batch.update(doc(cultures, item.id), { count: increment(liked ? -1 : 1) });
      try {
        await batch.commit();
        if (session !== current) return;
        const updated = items.find((entry) => entry.id === item.id);
        if (!browser.hidden) {
          const changed = updated && isRipe(updated) !== isRipe(item);
          if (changed && ripe === isRipe(item)) ripe = isRipe(updated);
          if (changed && !liked && isRipe(updated)) {
            showToast("新しい地底文化の誕生です！", true);
          }
        }
      } catch (error) {
        if (session === current) showToast("共感を保存できませんでした。");
        console.warn("共感の保存に失敗:", error);
      } finally {
        if (session === current) {
          pending.delete(item.id);
          renderList();
        }
      }
    });
    if (canDelete) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "culture-delete";
      remove.textContent = "削除";
      remove.setAttribute("aria-label", `「${item.name}」を削除`);
      remove.disabled = pending.has(item.id);
      remove.addEventListener("click", async () => {
        const current = session;
        if (!current || !canDelete || pending.has(item.id)) return;
        if (!confirm(`「${item.name}」を全員の広場から削除しますか？\nこの操作は取り消せません。`)) return;
        pending.add(item.id);
        remove.disabled = like.disabled = true;
        try {
          await deleteDoc(doc(cultures, item.id));
        } catch (error) {
          if (session === current) showToast("削除できませんでした。権限を確認してください。");
          console.warn("文化の削除に失敗:", error);
        } finally {
          if (session === current) {
            pending.delete(item.id);
            renderList();
          }
        }
      });
      article.querySelector("header").append(remove);
    }
    return article;
  }

  function renderList() {
    tabs.forEach((tab, index) => tab.setAttribute("aria-pressed", String(index === Number(ripe))));
    list.replaceChildren(...items.filter((item) => isRipe(item) === ripe).map(card));
    if (!loaded) list.textContent = "読み込み中…";
    else if (!list.childElementCount) list.textContent = "まだ文化はありません。";
    if (failed) list.textContent = "読み込めませんでした。交流スペースに入り直してください。";
  }

  function showList(nextRipe) {
    ripe = nextRipe;
    form.hidden = true;
    browser.hidden = false;
    dialog.querySelector("h2").textContent = "文化の広場";
    clearToast();
    renderList();
    dialog.scrollTop = 0;
  }

  tabs.forEach((tab, index) => tab.addEventListener("click", () => showList(index === 1)));
  browser.querySelector("#culture-add").addEventListener("click", () => {
    clearToast();
    form.reset();
    browser.hidden = true;
    form.hidden = false;
    dialog.querySelector("h2").textContent = "文化のタネをまく";
    form.elements.title.focus();
  });
  form.querySelector('button[type="button"]').addEventListener("click", () => {
    showList(tabs[1].getAttribute("aria-pressed") === "true");
  });
  const fields = [form.elements.title, form.elements.description];
  function updateLength(field, length) {
    field.parentElement.querySelector(".culture-length").textContent = `${length} / ${field.maxLength}字`;
  }

  function validateText() {
    let valid = true;
    for (const field of fields) {
      const blocked = /死ね|クズ|バカ|消えろ/.test(field.value.replace(/[\s　]/g, ""));
      field.setAttribute("aria-invalid", String(blocked));
      if (blocked) valid = false;
    }
    if (valid) clearToast();
    else showToast("使えない言葉が含まれています。書き直してください。");
    return valid;
  }

  form.addEventListener("input", (event) => {
    updateLength(event.target, event.target.value.length);
    if (!event.isComposing) validateText();
  });
  form.addEventListener("compositionend", validateText);
  form.addEventListener("reset", () => {
    for (const field of fields) {
      field.removeAttribute("aria-invalid");
      updateLength(field, 0);
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const current = session;
    if (!current || submit.disabled || !validateText()) return;
    const name = form.elements.title.value.trim();
    const description = form.elements.description.value.trim();
    if (!name || !description) {
      showToast("文化の名前と説明を入力してね。");
      return;
    }
    submit.disabled = true;
    clearToast();
    try {
      await addDoc(cultures, {
        name, description, count: 0, uid: current.uid, createdAt: serverTimestamp(),
      });
      if (session === current) showList(false);
    } catch (error) {
      if (session === current) showToast("投稿できませんでした。もう一度試してね。");
      console.warn("文化の保存に失敗:", error);
    } finally {
      if (session === current) submit.disabled = false;
    }
  });

  view.querySelector(".culture-plaza").addEventListener("click", () => {
    showList(false);
    dialog.showModal();
  });
  dialog.querySelector(".space-dialog-close").addEventListener("click", () => dialog.close());

  let scrollTimer;
  dialog.addEventListener("scroll", () => {
    dialog.classList.add("is-scrolling");
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => dialog.classList.remove("is-scrolling"), 800);
  });

  function stop() {
    dialog.close();
    session = null;
    subscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
    pending.clear();
    likes.clear();
    items = [];
    answers = replies = gifts = undefined;
    loaded = likesLoaded = failed = false;
    canDelete = false;
    submit.disabled = false;
    form.reset();
    list.replaceChildren();
  }

  function start() {
    stop();
    const current = getSession();
    session = current;
    renderRecord();
    function listen(source, update, required = false) {
      subscriptions.push(onSnapshot(source, (snapshot) => {
        if (session !== current) return;
        update(snapshot);
        renderRecord();
        if (required && dialog.open) renderList();
      }, (error) => {
        if (session !== current) return;
        console.warn("共創記録の取得に失敗:", error);
        if (required) {
          failed = true;
          renderList();
        }
      }));
    }

    if (current.canSave) {
      const role = doc(db, "spaceModerators", current.uid);
      function setPermission(enabled) {
        if (session !== current || canDelete === enabled) return;
        canDelete = enabled;
        if (dialog.open) renderList();
      }
      subscriptions.push(onSnapshot(role, { includeMetadataChanges: true }, (snapshot) => {
        setPermission(!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites &&
          snapshot.data()?.cultures === true);
      }, () => setPermission(false)));
    }
    listen(query(cultures, orderBy("createdAt", "desc")), (snapshot) => {
      items = snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
      loaded = true;
    }, true);
    listen(collection(db, "users", current.uid, "cultureLikes"), (snapshot) => {
      likes = new Set(snapshot.docs.map((entry) => entry.id));
      likesLoaded = true;
    }, true);
    listen(doc(db, "spaceStats", "gifts"), (snapshot) => { gifts = snapshot.data()?.count; });
    listen(doc(db, "spaceStats", "conversations"), (snapshot) => { answers = snapshot.data()?.count ?? 0; });
    // NPC の返信がある投稿だけを交流に含める。
    listen(query(collection(db, "posts"), orderBy("npcReplyId")), (snapshot) => {
      replies = snapshot.docs.filter((post) => getNpcBoardReply(post.data())).length;
    });
  }

  return {
    start, stop,
    recordAnswer(characterId) {
      if (!session) return;
      const batch = writeBatch(db);
      batch.set(doc(db, "spaceAnswers", session.uid), { characterId, answeredAt: serverTimestamp() });
      batch.set(doc(db, "spaceStats", "conversations"), { count: increment(1) }, { merge: true });
      batch.commit().catch((error) => console.warn("交流回数の記録に失敗:", error));
    },
    setHouseCount(count) {
      houses = count;
      if (session) renderRecord();
    },
  };
}
