import { createCulturePlaza } from "./culture.js";
import { createRoomEditor, roomEntries, remainingItems, validRoomPhoto } from "./room.js";
import { db } from "./firebase.js";
import {
  addDoc,
  collection,
  deleteDoc,
  endAt,
  getDoc,
  increment,
  getDocsFromServer,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/13.0.0/firebase-firestore.js";
import { CHARACTERS } from "./sindan/characters.js";

// 掲示板と NPC で使う感情アイコン
// 投稿と NPC の返信に保存されている既存の ID は維持する。
export const SPACE_EMOTIONS = [
  { id: "happy", label: "喜ぶ", icon: "emotion-icon01.webp" },
  { id: "sad", label: "悲しい", icon: "emotion-icon02.webp" },
  { id: "neutral", label: "無表情", icon: "emotion-icon03.webp" },
  { id: "lonely", label: "寂しい", icon: "emotion-icon04.webp" },
  { id: "sleepy", label: "眠い", icon: "emotion-icon05.webp" },
  { id: "excited", label: "大笑い", icon: "emotion-icon06.webp" },
  { id: "troubled", label: "もう無理", icon: "emotion-icon07.webp" },
  { id: "curious", label: "疑問", icon: "emotion-icon08.webp" },
  { id: "surprised", label: "驚き", icon: "emotion-icon09.webp" },
];

export function getSpaceEmotion(id) {
  return SPACE_EMOTIONS.find((emotion) => emotion.id === id);
}

export function renderSpaceEmotion(emotion) {
  const icon = document.createElement("img");
  icon.className = "space-emotion-icon";
  // 後から掲示板に追加される過去の投稿も、表示時に読み込めるようにする。
  icon.loading = "lazy";
  icon.src = `./images/emotions/${emotion.icon}`;
  icon.alt = emotion.label;
  icon.title = emotion.label;
  icon.draggable = false;
  return icon;
}

const NPC_AVATARS = new Map(CHARACTERS.map(({ id }) => [id, `./images/avatars/${id}.webp`]));

function createNpcAvatar(src) {
  const image = document.createElement("img");
  image.className = "avatar-image";
  image.src = src;
  image.alt = "";
  return image;
}

// 日本時間の毎日同じ時刻に投稿する。
const NPC_BOARD_SCHEDULE = [
  {
    hour: 0,
    characterId: "stappy",
    text: "やっぴー！夜中まで起きてるスタッピーだぞ！！深夜テンションさらに上げてこ〜！",
    reading: "やっぴー！よなかまでおきてるすたっぴーだぞ！！しんやてんしょんさらにあげてこー！",
  },
  {
    hour: 6,
    characterId: "deepy",
    text: "おはよう！私たち地底人は朝の3時から起きてるんだけど、地上の人たちは6時くらいに起きるんだったよね！",
  },
  {
    hour: 9,
    characterId: "stappy",
    text: "今日も鉱石がまぶいね〜！みんな今日も鉱石より輝いてこ〜！！",
    reading: "きょうもこうせきがまぶいねー！みんなきょうもこうせきよりかがやいてこー！！",
  },
  {
    hour: 12,
    characterId: "hitopy",
    text: "お腹がすいたぞん、、、地上には美味しい料理というものがあるってきいたぞん。地底には料理がないから私も料理を食べてみたいぞん、、、",
    reading: "おなかがすいたぞん、、、ちじょうにはおいしいりょうりというものがあるってきいたぞん。ちていにはりょうりがないからわたしもりょうりをたべてみたいぞん、、、",
  },
  {
    hour: 15,
    characterId: "deepy",
    text: "地上では「おやつ時間」だよね！私たちは「ぼるか時間」っていう地上でいうおやつを食べる時間があるよ！",
  },
  {
    hour: 18,
    characterId: "hitopy",
    text: "地上の人たちは仕事終わりぞん？？私たちは寝る時間ぞん！",
    reading: "ちじょうのひとたちはしごとおわりぞん？？わたしたちはねるじかんぞん！",
  },
].map(withNpcAuthor);

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NPC_BOARD_FIRST_DAY = Date.parse("2026-12-10T00:00:00+09:00");

function boardMidnight(now) {
  return now - (now + 9 * HOUR_MS) % DAY_MS;
}

function withNpcAuthor({ characterId, ...post }) {
  const character = CHARACTERS.find(({ id }) => id === characterId);
  return { ...post, characterId, nickname: character.name, image: NPC_AVATARS.get(characterId) };
}

// 返信するかは投稿時に一度だけ抽選し、当たった場合は感情に対応する返信 ID を保存する。
// 保存済みの投稿にも新しい文面を表示するため、既存の返信 ID は引き継ぐ。
const NPC_BOARD_REPLY_CHANCE = 0.8;
const NPC_BOARD_REPLIES = [
  {
    id: "happy-deepy",
    emotion: "happy",
    characterId: "stappy",
    text: "えー！なんかいいことあった感じ？めっちゃいいじゃん☆ うれしい日はキラキラ度も上がるから、今日のあなた、最高に輝いてるよ！",
    reading: "えー！なんかいいことあったかんじ？めっちゃいいじゃん☆ うれしいひはきらきらどもあがるから、きょうのあなた、さいこうにかがやいてるよ！",
  },
  {
    id: "excited-simpy",
    emotion: "excited",
    characterId: "zarpy",
    text: "あはは！その笑い、ザーフィンの大波くらいデカいね！聞いてるだけでこっちまで楽しくなってきた！",
    reading: "あはは！そのわらい、ざーふぃんのおおなみくらいでかいね！きいてるだけでこっちまでたのしくなってきた！",
  },
  {
    id: "surprised-zarpy",
    emotion: "surprised",
    characterId: "zarpy",
    text: "えっ、ほんとに!? 砂の波がいきなり来たときくらいびっくりした！それ、もっとくわしく聞かせて！",
    reading: "えっ、ほんとに!? すなのなみがいきなりきたときくらいびっくりした！それ、もっとくわしくきかせて！",
  },
  {
    id: "sad-deepy",
    emotion: "sad",
    characterId: "nasupy",
    text: "そっか、つらかったね。植物にも、しおれてしまう日があるんだ。ゆっくりお水をあげるみたいに、今日は自分をいたわってあげてね。",
    reading: "そっか、つらかったね。しょくぶつにも、しおれてしまうひがあるんだ。ゆっくりおみずをあげるみたいに、きょうはじぶんをいたわってあげてね。",
  },
  {
    id: "troubled-hitopy",
    emotion: "troubled",
    characterId: "nasupy",
    text: "がんばりすぎちゃったんだね。葉っぱも、休む時間がないと元気に育たないんだよ。今日はここまでにして、ゆっくり休もう。",
    reading: "がんばりすぎちゃったんだね。はっぱも、やすむじかんがないとげんきにそだたないんだよ。きょうはここまでにして、ゆっくりやすもう。",
  },
  {
    id: "lonely-simpy",
    emotion: "lonely",
    characterId: "deepy",
    text: "さみしいときは、いつでも地底に遊びに来てね！わたしたちはずっとここにいるよ。またたくさんお話ししよう！",
  },
  {
    id: "neutral-simpy",
    emotion: "neutral",
    characterId: "simpy",
    text: "……なにもない日も、わるくないよね。静かにしてると、小さな音が聞こえてくるんだ。今日はどんな音がしてるかな。",
    reading: "……なにもないひも、わるくないよね。しずかにしてると、ちいさなおとがきこえてくるんだ。きょうはどんなおとがしてるかな。",
  },
  {
    id: "sleepy-chippy",
    emotion: "sleepy",
    characterId: "chippy",
    text: "眠いときは、休むのも大事な仕事。今日の分はもう十分がんばったはず。しっかり寝て、また明日。",
    reading: "ねむいときは、やすむのもだいじなしごと。きょうのぶんはもうじゅうぶんがんばったはず。しっかりねて、またあした。",
  },
  {
    id: "curious-deepy",
    emotion: "curious",
    characterId: "hitopy",
    text: "いい疑問だね。家を建てるときも、まず「どうしてだろう？」から考えるんだ。あせらず、ひとつずつ考えてみよう。",
    reading: "いいぎもんだね。いえをたてるときも、まず「どうしてだろう？」からかんがえるんだ。あせらず、ひとつずつかんがえてみよう。",
  },
].map(withNpcAuthor);

function getNpcBoardReply(post) {
  return NPC_BOARD_REPLIES.find(({ id, emotion }) => id === post.npcReplyId && emotion === post.emotion);
}

function chooseNpcBoardReply(emotion) {
  const reply = NPC_BOARD_REPLIES.find((reply) => reply.emotion === emotion);
  if (!reply || Math.random() >= NPC_BOARD_REPLY_CHANCE) return null;
  return reply.id;
}

// NPC の配置と会話データ
// 背景イラストの空き地。各座標は地層の幅・高さに対する割合。
const NPC_SPAWN_POINTS = [
  // 上層
  [
    [0.24, 0.30], [0.47, 0.37], [0.62, 0.27], [0.77, 0.35],
    [0.15, 0.54], [0.23, 0.49], [0.39, 0.45], [0.55, 0.50],
    [0.76, 0.49], [0.85, 0.57], [0.25, 0.67], [0.36, 0.62],
    [0.64, 0.62], [0.37, 0.73], [0.50, 0.77], [0.63, 0.73],
  ],
  // 中層
  [
    [0.19, 0.33], [0.36, 0.27], [0.55, 0.29], [0.71, 0.34],
    [0.15, 0.53], [0.29, 0.51], [0.44, 0.44], [0.58, 0.58],
    [0.74, 0.52], [0.85, 0.44], [0.25, 0.65], [0.40, 0.72],
    [0.52, 0.69], [0.67, 0.73],
  ],
  // 深層の下端は固定の操作ボタンと重なるため、出現候補から外す。
  [
    [0.25, 0.31], [0.42, 0.32], [0.58, 0.31], [0.75, 0.32],
    [0.15, 0.43], [0.34, 0.46], [0.64, 0.45], [0.85, 0.42],
    [0.26, 0.54], [0.46, 0.60], [0.59, 0.55], [0.74, 0.58],
  ],
];

const NPC_ANSWER_EMOTIONS = {
  correct: "happy",
  incorrect: "troubled",
};

const NPC_PORTRAITS = {
  deepy: "./images/deepy-2.webp",
  chippy: "./images/chippy-home.webp",
};

const NPC_FRIENDSHIP_DELTAS = {
  correct: 10,
  incorrect: -5,
};

const NPC_QUESTIONS = {
  deepy: [
    {
      text: "地上の人と話すとき、大切なことは？",
      answers: ["ずっと黙っている", "相手の話を聞く", "自分の話だけをする"],
      correctIndex: 1,
      correct: "地上の世界では相手の話を聞くことが大切だったんだ！思い出したよ！",
      incorrect: "違うみたい...正解は「相手の話を聞く」だって！",
    },
    {
      text: "地上について知りたいとき、どうする？",
      answers: ["友達に聞く", "目を閉じる", "何も調べない"],
      correctIndex: 0,
      correct: "そうだ！地上では友達っていう言葉があって、その友達に聞くことでいろんなことを知れるんだった！",
      incorrect: "違うみたい...正解は「友達に聞く」だって！",
    },
  ],
  chippy: [
    {
      text: "地上で植物を育てるとき、必要なものは？",
      reading: "ちじょうでしょくぶつをそだてるとき、ひつようなものは？",
      answers: ["砂糖", "油", "水"],
      correctIndex: 2,
      correct: "水が必要だって、この前DEEPY（ディーピー）から聞いたんだった！",
      incorrect: "違うみたい...正解は「水」だって！",
      replyReadings: {
        correct: "みずがひつようだって、このまえでぃーぴーからきいたんだった！",
        incorrect: "ちがうみたい...せいかいは「みず」だって！",
      },
    },
    {
      text: "地上では土に落ち葉を混ぜると、どうなるの？",
      reading: "ちじょうではつちにおちばをまぜると、どうなるの？",
      answers: ["土が石になる", "土の栄養になる", "土がなくなる"],
      correctIndex: 1,
      correct: "そうだ！土の栄養になるって地上の本で読んだかも！",
      incorrect: "違うみたい...正解は「土の栄養になる」だって！",
      replyReadings: {
        correct: "そうだ！つちのえいようになるってちじょうのほんでよんだかも！",
        incorrect: "ちがうみたい...せいかいは「つちのえいようになる」だって！",
      },
    },
  ],
  simpy: [
    {
      text: "音が聞こえないとき、最初に確認するものは？",
      reading: "おとがきこえないとき、さいしょにかくにんするものは？",
      answers: ["かばん", "靴", "耳"],
      correctIndex: 2,
      correct: "地上の人たちは耳があるってDEEPY（ディーピー）に聞いたんだった！",
      incorrect: "違うみたい...正解は「耳」だって！",
      replyReadings: {
        correct: "ちじょうのひとたちはみみがあるってでぃーぴーにきいたんだった！",
        incorrect: "ちがうみたい...せいかいは「みみ」だって！",
      },
    },
    {
      text: "山で大きな声を出すと、返ってくる音は？",
      reading: "やまでおおきなこえをだすと、かえってくるおとは？",
      answers: ["やまびこ", "雨の音", "音楽"],
      correctIndex: 0,
      correct: "地上にも山があって、やまびこっていう音が返ってくる現象もあるって本で読んだかも！",
      incorrect: "違うみたい...正解は「やまびこ」だって！",
      replyReadings: {
        correct: "ちじょうにもやまがあって、やまびこっていうおとがかえってくるげんしょうもあるってほんでよんだかも！",
        incorrect: "ちがうみたい...せいかいは「やまびこ」だって！",
      },
    },
  ],
  nasupy: [
    {
      text: "地上で植物を元気に育てるために必要なものは？",
      reading: "ちじょうでしょくぶつをげんきにそだてるためにひつようなものは？",
      answers: ["テレビ", "太陽の光", "おもちゃ"],
      correctIndex: 1,
      correct: "太陽の光が必要だったみたい！太陽を見たことがあるDEEPY（ディーピー）が昔言ってた！",
      incorrect: "違うみたい...正解は「太陽の光」だって！",
      replyReadings: {
        correct: "たいようのひかりがひつようだったみたい！たいようをみたことがあるでぃーぴーがむかしいってた！",
        incorrect: "ちがうみたい...せいかいは「たいようのひかり」だって！",
      },
    },
    {
      text: "地上の花が枯れそうなとき、どうする？",
      reading: "ちじょうのはながかれそうなとき、どうする？",
      answers: ["そのまま放っておく", "花を隠す", "水や日当たりを確認する"],
      correctIndex: 2,
      correct: "水や日当たりを確認することが大切って、本から学んだCHIPPY（チッピー）が前に言ってた！",
      incorrect: "違うみたい...正解は「水や日当たりを確認する」だって！",
      replyReadings: {
        correct: "みずやひあたりをかくにんすることがたいせつって、ほんからまなんだちっぴーがまえにいってた！",
        incorrect: "ちがうみたい...せいかいは「みずやひあたりをかくにんする」だって！",
      },
    },
  ],
  hitopy: [
    {
      text: "地上の家を建てる前に準備するものは？",
      reading: "ちじょうのいえをたてるまえにじゅんびするものは？",
      answers: ["お弁当", "設計図", "ぬいぐるみ"],
      correctIndex: 1,
      correct: "設計図っていう紙が必要だって、昔地上の本で読んだこと思い出したぞん！",
      incorrect: "違うみたい...正解は「設計図」だったぞん！",
      replyReadings: {
        correct: "せっけいずっていうかみがひつようだって、むかしちじょうのほんでよんだことおもいだしたぞん！",
        incorrect: "ちがうみたい...せいかいは「せっけいず」だったぞん！",
      },
    },
    {
      text: "地上の家の部屋を明るくするために使うものは？",
      reading: "ちじょうのいえのへやをあかるくするためにつかうものは？",
      answers: ["窓", "石", "土"],
      correctIndex: 0,
      correct: "地上の家にも窓があるってDEEPY（ディーピー）からこの前聞いたんだったぞん！",
      incorrect: "違うみたい...正解は「窓」だったぞん！",
      replyReadings: {
        correct: "ちじょうのいえにもまどがあるってでぃーぴーからこのまえきいたんだったぞん！",
        incorrect: "ちがうみたい...せいかいは「まど」だったぞん！",
      },
    },
  ],
  zarpy: [
    {
      text: "海でサーフィンをするときに乗るものは？",
      reading: "うみでさーふぃんをするときにのるものは？",
      answers: ["自転車", "スケートボード", "サーフボード"],
      correctIndex: 2,
      correct: "昔DEEPYが地上の人たちからサーフボードを借りてたの思い出した！",
      incorrect: "違うみたい...正解は「サーフボード」だって！",
      replyReadings: {
        correct: "むかしでぃーぴーがちじょうのひとたちからさーふぼーどをかりてたのおもいだした！",
        incorrect: "ちがうみたい...せいかいは「さーふぼーど」だって！",
      },
    },
    {
      text: "海に入る前に確認したほうがいいことは？",
      reading: "うみにはいるまえにかくにんしたほうがいいことは？",
      answers: ["山の高さ", "波や天気", "花の色"],
      correctIndex: 1,
      correct: "波や天気を確認することが大切って地上の人から聞いたんだった！地底でも砂の波を確認することが大切だよ！",
      incorrect: "違うみたい...正解は「波や天気」だって！",
      replyReadings: {
        correct: "なみやてんきをかくにんすることがたいせつってちじょうのひとからきいたんだった！ちていでもすなのなみをかくにんすることがたいせつだよ！",
        incorrect: "ちがうみたい...せいかいは「なみやてんき」だって！",
      },
    },
  ],
  stappy: [
    {
      text: "地上の人たちが服をデザインするときに大切にしていることは？",
      reading: "ちじょうのひとたちがふくをでざいんするときにたいせつにしていることは？",
      answers: ["色や形", "魚の大きさ", "車の速さ"],
      correctIndex: 0,
      correct: "地上で服のデザインする時は、色や形を大切にしてるって本で読んだわ！！私も服を作ってみたい〜！",
      incorrect: "違うみたい...正解は「色や形」だってさ〜！",
      replyReadings: {
        correct: "ちじょうでふくのでざいんするときは、いろやかたちをたいせつにしてるってほんでよんだわ！！わたしもふくをつくってみたい〜！",
        incorrect: "ちがうみたい...せいかいは「いろやかたち」だってさ〜！",
      },
    },
    {
      text: "地上の人たちがおしゃれな写真をSNSっていうものに投稿するとき、何が大切？",
      reading: "ちじょうのひとたちがおしゃれなしゃしんをえすえぬえすっていうものにとうこうするとき、なにがたいせつ？",
      answers: ["写真を真っ暗にする", "何も説明しない", "写真の見せ方"],
      correctIndex: 2,
      correct: "写真の見せ方が重要だってこの前DEEPY（ディーピー）に聞いたんだったわ！",
      incorrect: "違うみたい...正解は「写真の見せ方」だってさ〜！",
      replyReadings: {
        correct: "しゃしんのみせかたがじゅうようだってこのまえでぃーぴーにきいたんだったわ！",
        incorrect: "ちがうみたい...せいかいは「しゃしんのみせかた」だってさ〜！",
      },
    },
  ],
};

// 地底文字。対照表の原画（1162 × 892）の切り出し位置を左、上、幅、高さで指定する。
const UNDERGROUND_MARKS = {
  a: [112, 185, 92, 87],
  i: [281, 190, 53, 89],
  u: [407, 214, 95, 49],
  e: [576, 190, 62, 95],
  o: [690, 193, 100, 103],
  k: [214, 364, 82, 54],
  s: [464, 374, 102, 64],
  t: [721, 372, 96, 70],
  n: [1014, 380, 56, 77],
  h: [187, 491, 110, 66],
  m: [459, 498, 55, 73],
  y: [748, 506, 47, 69],
  r: [976, 517, 76, 80],
  w: [177, 648, 72, 50],
  wo: [379, 647, 64, 50],
  nasal: [579, 658, 76, 47],
  voiced: [742, 659, 50, 39],
  semiVoiced: [910, 664, 49, 46],
  long: [410, 799, 52, 28],
  small: [175, 765, 49, 86],
};
const UNDERGROUND_VOWELS = ["a", "i", "u", "e", "o"];
const UNDERGROUND_KANA_ROWS = [
  ["", "あいうえお"], ["k", "かきくけこ"], ["s", "さしすせそ"],
  ["t", "たちつてと"], ["n", "なにぬねの"], ["h", "はひふへほ"],
  ["m", "まみむめも"], ["y", "や ゆ よ"], ["r", "らりるれろ"], ["w", "わ"],
];
const UNDERGROUND_SMALL_KANA = {
  ぁ: "あ", ぃ: "い", ぅ: "う", ぇ: "え", ぉ: "お",
  っ: "つ", ゃ: "や", ゅ: "ゆ", ょ: "よ", ゎ: "わ",
};
const PHRASEBOOK_READINGS = {
  a: "あ", i: "い", u: "う", e: "え", o: "お",
  wo: "を", nasal: "ん", voiced: "゛", semiVoiced: "゜",
  long: "ー", small: "小文字",
};
const PHRASEBOOK_ROW_MARKS = ["k", "s", "t", "n", "h", "m", "y", "r"];
const PHRASEBOOK_FIELDS = [
  ["a", "i", "u", "e", "o"],
  PHRASEBOOK_ROW_MARKS.slice(0, 6),
  [...PHRASEBOOK_ROW_MARKS.slice(6), "w", "wo", "nasal"],
  ["voiced", "semiVoiced", "long", "small"],
].flatMap((ids, index) => ids.map((id) => ({ id, gridRow: index + 1 })));

function undergroundMark(id) {
  const [x, y, width, height] = UNDERGROUND_MARKS[id];
  const mark = document.createElement("span");
  mark.className = "space-underground-mark";
  mark.style.setProperty("--underground-mark-scale", Math.min(1, height / 80));
  mark.style.aspectRatio = `${width} / ${height}`;
  mark.style.backgroundSize = `${1162 / width * 100}% ${892 / height * 100}%`;
  mark.style.backgroundPosition = `${x / (1162 - width) * 100}% ${y / (892 - height) * 100}%`;
  return mark;
}

function composeUndergroundLine(reading) {
  const line = document.createElement("span");
  line.className = "space-underground-text";
  line.setAttribute("role", "img");
  line.setAttribute("aria-label", "地底文字のメッセージ");
  const kana = reading.normalize("NFKC")
    .replace(/[ァ-ヶ]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) - 0x60));

  for (const letter of kana) {
    if (/^[、。！？!?.〜☆「」\s]$/u.test(letter)) {
      line.append(letter);
      continue;
    }
    const glyph = document.createElement("span");
    glyph.className = "space-underground-glyph";
    const standalone = { ん: "nasal", を: "wo", "ー": "long" }[letter];
    if (standalone) {
      glyph.append(undergroundMark(standalone));
      line.append(glyph);
      continue;
    }
    const [base, mark] = letter.normalize("NFD");
    const regular = UNDERGROUND_SMALL_KANA[base] || base;
    const row = UNDERGROUND_KANA_ROWS.find(([, letters]) => letters.includes(regular));
    if (!row) return null;
    const [consonant, letters] = row;
    if (UNDERGROUND_SMALL_KANA[base]) glyph.classList.add("is-small");
    if (consonant) glyph.append(undergroundMark(consonant));
    glyph.append(undergroundMark(UNDERGROUND_VOWELS[letters.indexOf(regular)]));
    if (mark === "\u3099" || mark === "\u309a") {
      const accent = undergroundMark(mark === "\u3099" ? "voiced" : "semiVoiced");
      accent.classList.add("space-underground-accent");
      glyph.append(accent);
    }
    line.append(glyph);
  }
  return line;
}

function initPhrasebook(getSession) {
  const book = document.getElementById("space-phrasebook");
  const notes = book.querySelector("#space-phrasebook-notes");
  const status = book.querySelector("#space-phrasebook-status");
  const answerButton = book.querySelector("#space-phrasebook-answer-button");
  const answerStatus = book.querySelector("#space-phrasebook-answer-status");
  let answerTimer;

  function hideAnswers() {
    clearTimeout(answerTimer);
    notes.classList.remove("is-showing-answers");
    answerStatus.textContent = "";
  }

  answerButton.addEventListener("click", () => {
    clearTimeout(answerTimer);
    notes.classList.add("is-showing-answers");
    const readings = Array.from(notes.querySelectorAll(".space-phrasebook-answer"), (answer) => answer.textContent);
    answerStatus.textContent = readings.join("、");
    answerTimer = setTimeout(hideAnswers, 2000);
  });
  book.addEventListener("close", hideAnswers);

  document.getElementById("space-phrasebook-open").addEventListener("click", () => {
    const { uid } = getSession();
    status.textContent = "";
    const fields = PHRASEBOOK_FIELDS.map(({ id, gridRow }, index) => {
      const label = document.createElement("label");
      label.style.gridRow = gridRow;
      const symbol = document.createElement("span");
      symbol.className = "space-phrasebook-symbol";
      symbol.setAttribute("aria-hidden", "true");
      const mark = undergroundMark(id);
      const row = UNDERGROUND_KANA_ROWS.find(([consonant]) => consonant === id);
      const suffix = PHRASEBOOK_ROW_MARKS.includes(id) ? "行" : "";
      const answer = document.createElement("span");
      answer.className = "space-phrasebook-answer";
      answer.textContent = PHRASEBOOK_READINGS[id] ?? row[1][0];
      symbol.append(mark, answer);

      const entry = document.createElement("span");
      entry.className = "space-phrasebook-entry";
      const input = document.createElement("input");
      input.type = "text";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.setAttribute("aria-label", `記号${index + 1}の読み方メモ${suffix ? "（「行」の前）" : ""}`);
      const key = `deepys-phrasebook:${uid || "guest"}:${id}`;
      try {
        input.value = localStorage.getItem(key) || "";
      } catch {
        status.textContent = "このブラウザではメモを保存できません。";
      }
      input.addEventListener("input", () => {
        try {
          if (input.value) localStorage.setItem(key, input.value);
          else localStorage.removeItem(key);
        } catch {
          status.textContent = "このブラウザではメモを保存できません。";
        }
      });
      entry.append(input, suffix);
      label.append(symbol, entry);
      return label;
    });
    notes.replaceChildren(...fields, answerButton);
    book.showModal();
  });
  return book;
}

function createUndergroundTranslation(line, button) {
  let japanese = "";
  let underground = null;
  let translated = false;

  function render() {
    line.replaceChildren(translated || !underground ? japanese : underground);
    line.scrollTop = 0;
    button.hidden = !underground;
    const label = translated ? "地底文字に戻す" : "翻訳";
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  button.addEventListener("click", () => {
    translated = !translated;
    render();
  });

  return (text, reading, { reset = false } = {}) => {
    if (reset) translated = false;
    japanese = text;
    underground = reading ? composeUndergroundLine(reading) : null;
    render();
  };
}

// 掲示板の表示
// 相対時間のフォーマット
function formatRelativeTime(publishedAt) {
  if (!Number.isFinite(publishedAt)) return "たった今";
  const diffSec = Math.floor((Date.now() - publishedAt) / 1000);
  if (diffSec < 60) return "たった今";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}分前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}時間前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay}日前`;
}

function createBoardTime(publishedAt) {
  const time = document.createElement("time");
  time.className = "board-time";
  if (Number.isFinite(publishedAt)) time.dateTime = new Date(publishedAt).toISOString();
  time.textContent = formatRelativeTime(publishedAt);
  return time;
}

function createBoardItem(post, characterImage) {
  const item = document.createElement("div");
  item.className = "board-item";
  const avatar = document.createElement("div");
  avatar.className = "board-avatar";
  if (characterImage) {
    avatar.append(createNpcAvatar(characterImage));
  } else {
    avatar.dataset.uid = post.uid || "";
    avatar.dataset.avatar = post.avatar || "pink";
  }
  const body = document.createElement("div");
  body.className = "board-body";
  const meta = document.createElement("div");
  meta.className = "board-meta";
  const author = document.createElement("span");
  author.className = "board-author";
  author.textContent = post.nickname || "名無しの地底人";
  const text = document.createElement("p");
  text.className = "board-text";
  meta.append(author);
  body.append(meta, text);
  item.append(avatar, body);
  return { item, body, meta, text };
}

function createNpcBoardItem(post, publishedAt) {
  const { item, meta, text } = createBoardItem(post, post.image);
  item.classList.add("board-item-npc");
  const label = document.createElement("span");
  label.className = "board-npc-label";
  label.textContent = "地底人";
  meta.append(label);
  if (publishedAt !== undefined) {
    meta.append(createBoardTime(publishedAt));
  }
  if (!post.reading) {
    text.textContent = post.text;
    return item;
  }

  text.id = `board-npc-post-${post.id}`;
  text.setAttribute("aria-live", "polite");
  const translate = document.createElement("button");
  translate.className = "board-translate";
  translate.type = "button";
  translate.setAttribute("aria-controls", text.id);
  const icon = document.createElement("img");
  icon.src = "./images/translate-icon.svg";
  icon.alt = "";
  icon.width = 22;
  icon.height = 22;
  translate.append(icon);
  const showText = createUndergroundTranslation(text, translate);
  showText(post.text, post.reading);
  meta.append(translate);
  return item;
}

function createPlayerBoardItem(post, userId, deletePost, replyItem) {
  const { item, body, meta, text } = createBoardItem(post);
  meta.append(createBoardTime(post.createdAt?.toMillis?.()));

  const emotion = getSpaceEmotion(post.emotion);
  if (emotion) text.append(renderSpaceEmotion(emotion), " ");
  text.append(post.text || "");
  if (replyItem) body.append(replyItem);

  if (userId && post.uid === userId) {
    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "board-delete-btn";
    deleteBtn.title = "この投稿を削除";
    deleteBtn.setAttribute("aria-label", "この投稿を削除");
    deleteBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m2 0v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6h12Z" />
      </svg>
    `;
    deleteBtn.addEventListener("click", async () => {
      try {
        await deletePost(post.id);
      } catch (err) {
        console.error("投稿削除エラー:", err);
        alert("削除に失敗しました。");
      }
    });
    meta.append(deleteBtn);
  }
  return item;
}

export function createSpaceBoard(list, deletePost, renderAvatars, loadOlder) {
  const notice = document.createElement("p");
  notice.className = "board-empty";
  notice.textContent = "読み込み中...";
  list.replaceChildren(notice);
  let playerRows = [];
  let scheduledRows = new Map();
  let firstDay = Math.max(NPC_BOARD_FIRST_DAY, boardMidnight(Date.now()) - DAY_MS);
  const historyEnd = document.createElement("div");
  historyEnd.setAttribute("aria-hidden", "true");
  let olderBefore = null;
  let loading = false;
  let disposed = false;
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "board-empty";
  retry.textContent = "過去の投稿を再読み込み";
  retry.hidden = true;
  retry.addEventListener("click", loadHistory);

  async function loadHistory() {
    if (disposed || loading) return;
    if (olderBefore !== null && (olderBefore >= firstDay || firstDay <= NPC_BOARD_FIRST_DAY)) {
      loading = true;
      retry.hidden = true;
      try {
        await loadOlder();
      } catch (error) {
        console.error("過去の投稿の取得エラー:", error);
        retry.hidden = false;
      } finally {
        loading = false;
        if (!disposed) render();
      }
    } else if (firstDay > NPC_BOARD_FIRST_DAY) {
      firstDay -= DAY_MS;
      refreshSchedule();
    }
  }

  const historyObserver = new IntersectionObserver((entries) => {
    if (retry.hidden && entries.some((entry) => entry.isIntersecting)) loadHistory();
  }, { root: list, rootMargin: "0px 0px 200px 0px" });
  let replyItems = new Map();
  let mailTarget = null;
  let timer;

  function render() {
    const hasOlderDays = firstDay > NPC_BOARD_FIRST_DAY;
    const visiblePlayers = hasOlderDays
      ? playerRows.filter((row) => row.publishedAt >= firstDay)
      : playerRows;
    const rows = [...visiblePlayers, ...scheduledRows.values()].sort((a, b) => b.publishedAt - a.publishedAt);
    list.replaceChildren(...rows.map(({ item }) => item));
    // 通知の投稿が読み込み済みの範囲外なら、一時的に先頭に表示する。
    if (mailTarget) {
      if (list.contains(replyItems.get(mailTarget.id)?.item ?? null)) mailTarget = null;
      else list.prepend(mailTarget.item);
    }
    if (!playerRows.length && !mailTarget) list.append(notice);
    historyObserver.unobserve(historyEnd);
    if (!retry.hidden) list.append(retry);
    else if (!loading && (hasOlderDays || olderBefore !== null)) {
      list.append(historyEnd);
      historyObserver.observe(historyEnd);
    }
    if (visiblePlayers.length || mailTarget) renderAvatars?.();
  }

  function refreshSchedule() {
    const now = Date.now();
    const midnight = boardMidnight(now);
    const nextRows = new Map();
    let changed = false;
    for (let day = firstDay; day <= midnight; day += DAY_MS) {
      for (const post of NPC_BOARD_SCHEDULE) {
        const publishedAt = day + post.hour * HOUR_MS;
        if (publishedAt > now) break;
        let row = scheduledRows.get(publishedAt);
        if (!row) {
          const item = createNpcBoardItem({ ...post, id: `daily-${publishedAt}` }, publishedAt);
          row = { publishedAt, item };
          changed = true;
        }
        nextRows.set(publishedAt, row);
      }
    }
    const needsRender = changed || nextRows.size !== scheduledRows.size;
    scheduledRows = nextRows;
    if (needsRender) render();
    for (const time of list.querySelectorAll(".board-time[datetime]")) {
      const label = formatRelativeTime(Date.parse(time.dateTime));
      if (time.textContent !== label) time.textContent = label;
    }
    const next = now - now % MINUTE_MS + MINUTE_MS;
    clearTimeout(timer);
    timer = setTimeout(refreshSchedule, Math.max(0, next - Date.now()));
  }

  function onVisibilityChange() {
    if (!document.hidden) refreshSchedule();
  }
  refreshSchedule();
  document.addEventListener("visibilitychange", onVisibilityChange);

  return {
    focusReply(post) {
      const reply = getNpcBoardReply(post);
      const message = createNpcBoardItem({ ...reply, id: `reply-${post.id}` });
      message.classList.add("board-reply");
      const item = createPlayerBoardItem(post, post.uid, async (id) => {
        await deletePost(id);
        if (mailTarget?.id === id) {
          mailTarget = null;
          render();
        }
      }, message);
      mailTarget = { id: post.id, item };
      render();
      requestAnimationFrame(() => {
        if (!list.isConnected || !list.getClientRects().length) return;
        const target = list.contains(message) ? message : replyItems.get(post.id)?.item;
        if (!target) return;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center" });
      });
    },
    clearMailTarget() {
      if (!mailTarget) return;
      mailTarget = null;
      render();
    },
    renderPlayers(posts, userId, cursorTime = null) {
      olderBefore = cursorTime;
      const nextReplyItems = new Map();
      playerRows = posts.map((post) => {
        const reply = getNpcBoardReply(post);
        let replyItem;
        if (reply) {
          const cached = replyItems.get(post.id);
          replyItem = cached?.id === reply.id
            ? cached.item
            : createNpcBoardItem({ ...reply, id: `reply-${post.id}` });
          replyItem.classList.add("board-reply");
          nextReplyItems.set(post.id, { id: reply.id, item: replyItem });
        }
        return {
          publishedAt: post.createdAt?.toMillis?.() ?? 0,
          item: createPlayerBoardItem(post, userId, deletePost, replyItem),
        };
      });
      replyItems = nextReplyItems;
      notice.textContent = "ユーザーの投稿はまだありません。最初のメッセージを書いてみよう！";
      if (!loading) render();
    },
    showLoadError() {
      olderBefore = null;
      replyItems.clear();
      playerRows = [];
      notice.textContent = "ユーザーの投稿を読み込めませんでした。";
      render();
    },
    dispose() {
      disposed = true;
      historyObserver.disconnect();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    },
  };
}

// NPC の表示と会話
const ANSWER_TITLES = {
  correct: "正解",
  incorrect: "不正解",
};

function formatFriendshipDelta(delta) {
  return `${delta > 0 ? "+" : ""}${delta}%`;
}

function shuffled(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function getMapZoom(viewport) {
  return Number(getComputedStyle(viewport).getPropertyValue("--space-map-zoom")) || 1;
}

function overlaps(rect, other, gap) {
  return rect.left < other.right + gap && rect.right > other.left - gap &&
    rect.top < other.bottom + gap && rect.bottom > other.top - gap;
}

function mapGiftButton(recipient, openGift) {
  const button = document.createElement("button");
  button.className = "space-gift-button space-map-gift";
  button.type = "button";
  const label = `${recipient.name}にプレゼントを贈る`;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-controls", "space-item-box");
  button.title = label;
  button.addEventListener("click", () => openGift(recipient));
  return button;
}

export function createSpaceNpcs(viewport, dialog, onFriendshipChange, openGift, recordAnswer) {
  const layers = [...viewport.querySelectorAll(".stratum-layer")];
  const nameArt = dialog.querySelector("#space-npc-name-art");
  const portrait = dialog.querySelector("#space-npc-portrait");
  const line = dialog.querySelector("#space-npc-line");
  const translationButton = dialog.querySelector("#space-npc-translate");
  const giftButton = dialog.querySelector("#space-npc-gift");
  const options = dialog.querySelector("#space-npc-options");
  const continueForm = dialog.querySelector(".space-npc-continue-form");
  const continueButton = continueForm.querySelector("button");
  const resultCard = dialog.querySelector(".space-npc-result");
  const resultTitle = dialog.querySelector("#space-npc-result-title");
  const friendshipStatus = dialog.querySelector("#space-npc-friendship-status");
  const showLine = createUndergroundTranslation(line, translationButton);
  const lastQuestionByCharacter = new Map();
  let npcs = [];
  let pendingLayout = 0;
  let conversationNumber = 0;
  let recipient = null;
  giftButton.addEventListener("click", () => {
    if (recipient) openGift(recipient);
  });

  function placeNpcs() {
    pendingLayout = 0;
    if (!viewport.clientWidth || !npcs.length) return;
    const gap = 12 * getMapZoom(viewport);
    const occupied = [...viewport.querySelectorAll(".culture-plaza, .culture-bubble, .placed-house, .house-speech")]
      .map((element) => element.getBoundingClientRect())
      .filter((rect) => rect.width && rect.height);

    npcs.forEach((npc) => {
      // 住宅の表示が更新されても、案内した地底人の位置は保つ。
      if (npc.isVisitTarget && !npc.marker.hidden) {
        occupied.push(npc.marker.getBoundingClientRect());
        return;
      }
      npc.marker.hidden = false;
      const placed = npc.spots.some(([x, y], index) => {
        npc.marker.style.left = `${x * 100}%`;
        npc.marker.style.top = `${y * 100}%`;
        const rect = npc.marker.getBoundingClientRect();
        // 診断から会いに来た相手は、空き地がなくても表示する。
        const lastVisitSpot = npc.isVisitTarget && index === npc.spots.length - 1;
        if (!lastVisitSpot && occupied.some((other) => overlaps(rect, other, gap))) return false;
        occupied.push(rect);
        return true;
      });
      npc.marker.hidden = !placed;
    });
  }

  function updateLayout() {
    if (npcs.length && !pendingLayout) pendingLayout = requestAnimationFrame(placeNpcs);
  }

  function setEmotion(npc, id) {
    const emotion = getSpaceEmotion(id);
    npc.emotion = emotion;
    npc.trigger.setAttribute("aria-label", `${npc.character.name}と話す（${emotion.label}）`);
    npc.bubble.replaceChildren(renderSpaceEmotion(emotion));
  }

  function talk(npc) {
    if (dialog.open) return;
    const conversation = ++conversationNumber;
    const { character } = npc;
    recipient = { id: character.id, name: character.name, kind: "npc" };
    const questions = NPC_QUESTIONS[character.id];
    const previous = lastQuestionByCharacter.get(character.id);
    const choices = questions.length > 1 ? questions.filter((question) => question !== previous) : questions;
    const prompt = choices[Math.floor(Math.random() * choices.length)];
    lastQuestionByCharacter.set(character.id, prompt);
    dialog.dataset.character = character.id;
    nameArt.src = `./images/messagewindow-${character.id}.svg`;
    nameArt.alt = character.name;
    portrait.src = NPC_PORTRAITS[character.id] ?? character.image;
    showLine(prompt.text, prompt.reading, { reset: true });
    options.replaceChildren();
    options.inert = false;
    continueForm.hidden = true;
    prompt.answers.forEach((answer, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = answer;
      button.addEventListener("click", async () => {
        if (options.inert) return;
        const result = index === prompt.correctIndex ? "correct" : "incorrect";
        setEmotion(npc, NPC_ANSWER_EMOTIONS[result]);
        options.inert = true;
        showLine(prompt[result], prompt.replyReadings?.[result]);
        resultCard.dataset.outcome = result;
        resultTitle.textContent = ANSWER_TITLES[result];
        friendshipStatus.removeAttribute("data-save-error");
        friendshipStatus.textContent = "";
        continueForm.hidden = false;
        continueButton.focus();

        try {
          recordAnswer(character.id);
          const { delta: preview, saved } = onFriendshipChange(NPC_FRIENDSHIP_DELTAS[result]);
          friendshipStatus.textContent = formatFriendshipDelta(preview);
          const change = await saved;
          if (!dialog.open || conversation !== conversationNumber || !change) return;
          if (change.delta !== preview) friendshipStatus.textContent = formatFriendshipDelta(change.delta);
        } catch (error) {
          console.error("交流スペースの友情ポイントの保存エラー:", error);
          if (dialog.open && conversation === conversationNumber) {
            friendshipStatus.setAttribute("data-save-error", "");
            friendshipStatus.textContent = "保存できませんでした";
          }
        }
      }, { once: true });
      options.append(button);
    });
    dialog.showModal();
  }

  return {
    enter(visitCharacterId) {
      if (npcs.length) return;
      const available = CHARACTERS.filter(({ id }) => Object.hasOwn(NPC_QUESTIONS, id));
      const preview = available.find(({ id }) => id === "hitopy");
      // 試作中は地底文字の会話を上層ですぐ確認できるようにする。
      const characters = shuffled(available.filter((character) => character !== preview));
      if (preview) characters.unshift(preview);
      const targetIndex = characters.findIndex(({ id }) => id === visitCharacterId);
      if (targetIndex >= layers.length) {
        const firstRandomLayer = preview && layers.length > 1 ? 1 : 0;
        const layerIndex = firstRandomLayer + Math.floor(Math.random() * (layers.length - firstRandomLayer));
        [characters[layerIndex], characters[targetIndex]] = [characters[targetIndex], characters[layerIndex]];
      }
      npcs = layers.slice(0, characters.length).map((layer, index) => {
        const character = characters[index];
        const isVisitTarget = character.id === visitCharacterId;
        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.className = "space-npc";
        trigger.dataset.character = character.id;
        const marker = document.createElement("div");
        marker.className = "space-npc-marker";
        marker.classList.toggle("is-visit-target", isVisitTarget);
        marker.hidden = true;
        const figure = document.createElement("div");
        figure.className = "space-npc-figure";
        trigger.setAttribute("aria-haspopup", "dialog");
        const bubble = document.createElement("span");
        bubble.className = "space-npc-bubble";
        bubble.style.backgroundImage = `url("./images/spcbbl-${character.id}.svg")`;
        bubble.setAttribute("aria-hidden", "true");
        const artFrame = document.createElement("span");
        artFrame.className = "space-npc-art";
        const art = document.createElement("img");
        art.src = character.id === "deepy" ? NPC_PORTRAITS.deepy : character.image;
        art.alt = "";
        art.draggable = false;
        artFrame.append(art);
        trigger.append(bubble, artFrame);
        const spots = shuffled(NPC_SPAWN_POINTS[index]);
        const npc = { character, marker, trigger, bubble, spots, isVisitTarget };
        setEmotion(npc, "curious");
        trigger.addEventListener("click", () => talk(npc));
        figure.append(trigger, mapGiftButton({ id: character.id, name: character.name, kind: "npc" }, openGift));
        marker.append(figure);
        layer.append(marker);
        return npc;
      });
      updateLayout();
      return npcs.find((npc) => npc.isVisitTarget);
    },
    leave() {
      if (dialog.open) dialog.close();
      cancelAnimationFrame(pendingLayout);
      pendingLayout = 0;
      npcs.forEach(({ marker }) => marker.remove());
      npcs = [];
      recipient = null;
    },
    updateLayout,
  };
}

// 友情ポイントとストーリーのクリア記録
export const STORY_FRIENDSHIP_REWARD = 20;
const FRIENDSHIP_SCORE_VERSION = 2;
export const STORY_CLEAR_FIELDS = [
  "chippyCleared", "simpyCleared", "hitopyCleared", "nasupyCleared",
];

export function clampFriendshipPoints(value) {
  const points = Number(value ?? 0);
  return Number.isFinite(points) ? Math.max(0, points) : 0;
}

export function friendshipPoints(data, legacy = {}) {
  const points = clampFriendshipPoints(data.friendshipPoints);
  if (data.friendshipScoreVersion === FRIENDSHIP_SCORE_VERSION) return points;

  // 古いプロフィールには端末にだけ残っているクリア記録やポイントがある。
  const clears = STORY_CLEAR_FIELDS.filter((field) => data[field] || legacy.clears?.[field]);
  return Math.max(points, clampFriendshipPoints(legacy.points), clears.length * STORY_FRIENDSHIP_REWARD);
}

export const FRIENDSHIP_BADGE = {
  id: "deepy-badge",
  name: "バッジ",
  image: "./images/deepy-badge.webp",
};

export function friendshipChange(data, legacy, delta, storyField) {
  const previous = friendshipPoints(data, legacy);
  const cleared = storyField && (data[storyField] || legacy.clears?.[storyField]);
  const points = clampFriendshipPoints(previous + (cleared ? 0 : delta));
  const fields = {
    friendshipPoints: points,
    friendshipScoreVersion: FRIENDSHIP_SCORE_VERSION,
  };
  // 旧データの不足分を補い、減点後も上向きに100%をまたぐたびに加算する。
  const owned = data.friendshipBadges ?? 0;
  const previousTier = Math.floor(previous / 100);
  const currentTier = Math.floor(points / 100);
  const restored = Math.max(0, previousTier - owned);
  const newBadges = restored + Math.max(0, currentTier - previousTier);
  fields.friendshipBadges = owned + newBadges;
  if (data.friendshipScoreVersion !== FRIENDSHIP_SCORE_VERSION) Object.assign(fields, legacy.clears);
  if (storyField) fields[storyField] = true;
  return {
    fields,
    delta: points - previous,
    newBadges,
    badgeMilestone: Math.max(previousTier, currentTier) * 100,
  };
}

// 住人の家とひとこと
function newSpaceId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

// 室内の操作範囲は画像に対する左・上・幅・高さの割合（%）。
const HOUSE_TYPES = [
  {
    id: "home-1",
    name: "赤い葉っぱの家",
    interior: {
      lit: "./images/home-1-interior-lit.webp",
      dark: "./images/home-1-interior-dark.webp",
      description: "丸い窓と階段のある木の部屋",
      lightLabel: "暖炉の火",
      light: [71.4, 59, 14.4, 25],
      door: [55, 44, 14, 32],
    },
  },
  {
    id: "home-2",
    name: "どんぐりの家",
    interior: {
      lit: "./images/home-2-interior-lit.webp",
      dark: "./images/home-2-interior-dark.webp",
      description: "花で飾られた木の扉と、小さな壁の灯りがある部屋",
      lightLabel: "壁の灯り",
      light: [87.5, 46, 10, 19],
      door: [21, 19, 17, 40],
    },
  },
  {
    id: "home-3",
    name: "丸太の家",
    interior: {
      lit: "./images/home-3-interior-lit.webp",
      dark: "./images/home-3-interior-dark.webp",
      description: "壁に絵が描かれた、吊りランプのある丸太の部屋",
      lightLabel: "吊りランプ",
      light: [41.7, 3, 13, 22],
      door: [39, 42, 18.5, 30],
    },
  },
  {
    id: "home-4",
    name: "きのこの家",
    interior: {
      lit: "./images/home-4-interior-lit.webp",
      dark: "./images/home-4-interior-dark.webp",
      description: "丸い窓と、きのこの形の棚がある部屋",
      lightLabel: "窓の明かり",
      light: [54, 24, 16, 26],
      door: [10.3, 30, 13.2, 44],
    },
  },
  {
    id: "home-5",
    name: "花のつぼみの家",
    interior: {
      lit: "./images/home-5-interior-lit.webp",
      dark: "./images/home-5-interior-dark.webp",
      description: "葉っぱの扉とランプのある花びらの部屋",
      lightLabel: "ランプ",
      light: [66, 55, 13, 22],
      door: [26, 26, 23, 51],
    },
  },
  {
    id: "home-6",
    name: "松ぼっくり屋根の家",
    interior: {
      lit: "./images/home-6-interior-lit.webp",
      dark: "./images/home-6-interior-dark.webp",
      description: "松ぼっくりの飾り、丸い木の扉、暖炉のある部屋",
      lightLabel: "暖炉の火",
      light: [75, 60, 14, 26],
      door: [21.5, 35, 22.5, 37.5],
    },
  },
];
const clamp = (value) => Math.min(1, Math.max(0, value));
export const HOUSE_MESSAGE_LIFETIME_MS = 24 * 60 * 60 * 1000;

export function latestHouseMessages(posts, now = Date.now()) {
  const messages = new Map();
  for (const post of posts) {
    if (!post || typeof post.uid !== "string" || !post.uid ||
      typeof post.text !== "string" || !post.text.trim()) continue;
    const timestamp = post.createdAt;
    const createdAtMs = typeof timestamp?.toMillis === "function"
      ? timestamp.toMillis()
      : timestamp instanceof Date ? timestamp.getTime() : NaN;
    if (!Number.isFinite(createdAtMs) || createdAtMs > now ||
      createdAtMs + HOUSE_MESSAGE_LIFETIME_MS <= now) continue;
    if ((messages.get(post.uid)?.createdAtMs ?? -Infinity) >= createdAtMs) continue;
    messages.set(post.uid, {
      text: post.text.trim(), createdAtMs,
      emotion: getSpaceEmotion(post.emotion),
      expiresAtMs: createdAtMs + HOUSE_MESSAGE_LIFETIME_MS,
    });
  }
  return messages;
}

// One home per profile. Older grid placements keep their first valid house.
export function normalizeSpaceHouses(value) {
  if (!Array.isArray(value)) return [];
  for (const house of value) {
    if (!house || typeof house.id !== "string" || !house.id ||
      !HOUSE_TYPES.some((type) => type.id === house.type)) continue;
    let { layer, x, y } = house;
    if (!Number.isInteger(layer) || layer < 1 || layer > 3 ||
      !Number.isFinite(x) || !Number.isFinite(y)) {
      if (!Number.isInteger(house.slot) || house.slot < 0 || house.slot >= 18) continue;
      layer = Math.floor(house.slot / 6) + 1;
      x = ((house.slot % 3) + 0.5) / 3;
      y = (house.slot % 6) < 3 ? 0.3 : 0.75;
    }
    return [{ id: house.id, type: house.type, layer, x: clamp(x), y: clamp(y), flipped: house.flipped === true }];
  }
  return [];
}

export function houseLocation(house) {
  if (!house) return "まだ家がありません";
  const [position] = normalizeSpaceHouses([house]);
  if (!position) return "まだ家がありません";
  return `第${position.layer}層・${position.x < 0.34 ? "左" : position.x > 0.66 ? "右" : "中央"}${position.y < 0.5 ? "上" : "下"}エリア`;
}

export function getHouseInterior(house) {
  return HOUSE_TYPES.find((type) => type.id === house?.type)?.interior;
}

export function createSpaceHousing({ onChange, canSave, ownerName = () => "私", ownerId = () => null, onPlacementStart = () => { }, onOwnHouseSelect, onResidentSelect, onGift, onLayoutChange = () => { } }) {
  const byId = (id) => document.getElementById(id);
  const viewport = byId("space-map-viewport");
  const wrapper = byId("space-map-wrapper");
  const picker = byId("house-picker");
  const previewEnter = byId("house-preview-enter");
  const grounds = [];
  const movePreview = document.createElement("div");
  movePreview.className = "placed-house house-move-preview";
  movePreview.setAttribute("aria-hidden", "true");
  let houses = [];
  let residents = [];
  let recentPosts = [];
  let houseMessages = new Map();
  let messageExpiryTimer = null;
  let mode = null;
  let pendingType = null;
  let revision = 0;
  let saveQueue = Promise.resolve();
  let hasSaveError = false;

  function positionElement(element, house) {
    element.style.left = `clamp(95px, ${house.x * 100}%, calc(100% - 95px))`;
    element.style.top = `clamp(100px, ${house.y * 100}%, calc(100% - 100px))`;
  }

  function groundPosition(ground, clientX, clientY) {
    const rect = ground.getBoundingClientRect();
    return { x: clamp((clientX - rect.left) / rect.width), y: clamp((clientY - rect.top) / rect.height) };
  }

  function followMovePointer(event) {
    if (mode !== "move" || !houses[0] || event.pointerType === "touch") return;
    movePreview.style.left = `${event.clientX}px`;
    movePreview.style.top = `${event.clientY}px`;
    if (!movePreview.isConnected) wrapper.before(movePreview);
  }

  document.addEventListener("pointermove", followMovePointer, { capture: true, passive: true });

  function addSpeechBubble(element) {
    const trigger = element.querySelector(".resident-house-trigger") || element;
    element.querySelector(".house-speech")?.remove();
    trigger.removeAttribute("aria-describedby");
    const post = houseMessages.get(element.dataset.ownerId);
    if (!post) return;
    const bubble = document.createElement("span");
    bubble.className = "house-speech";
    bubble.id = `house-speech-${element.dataset.ownerId}`;
    bubble.setAttribute("role", "note");
    bubble.setAttribute("aria-label", "24時間以内の最新のひとこと");
    const text = document.createElement("span");
    text.className = "house-speech-text";
    if (post.emotion) text.append(renderSpaceEmotion(post.emotion), " ");
    text.append(post.text);
    const time = document.createElement("time");
    time.className = "house-speech-time";
    time.dateTime = new Date(post.createdAtMs).toISOString();
    time.textContent = new Intl.DateTimeFormat("ja-JP", {
      month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(post.createdAtMs);
    bubble.append(text, time);
    element.appendChild(bubble);
    trigger.setAttribute("aria-describedby", bubble.id);
  }

  function refreshHouseMessages() {
    clearTimeout(messageExpiryTimer);
    messageExpiryTimer = null;
    const now = Date.now();
    houseMessages = latestHouseMessages(recentPosts, now);
    grounds.forEach((ground) => ground.querySelectorAll(".placed-house").forEach(addSpeechBubble));
    arrangeSpeechBubbles();
    const nextExpiry = Math.min(...Array.from(houseMessages.values(), (post) => post.expiresAtMs));
    if (Number.isFinite(nextExpiry)) {
      messageExpiryTimer = setTimeout(refreshHouseMessages, Math.max(1, nextExpiry - now));
    }
  }

  function arrangeSpeechBubbles() {
    const zoom = getMapZoom(viewport);
    const horizontalGap = 8 * zoom;
    const verticalGap = 10 * zoom;
    grounds.forEach((ground) => {
      const placements = Array.from(ground.querySelectorAll(".house-speech"), (bubble) => ({
        bubble,
        nameOffset: bubble.parentElement.querySelector(".house-nameplate").offsetWidth / 2,
      }));
      placements.forEach(({ bubble, nameOffset }) => {
        bubble.style.setProperty("--speech-name-offset", `${nameOffset}px`);
        bubble.style.setProperty("--speech-lift", "0px");
      });
      const occupied = [];
      placements.forEach(({ bubble }) => {
        const rect = bubble.getBoundingClientRect();
        if (!rect.width) return;
        let top = rect.top;
        let bottom = rect.bottom;
        let lift = 0;
        let overlap;
        while ((overlap = occupied.find((other) =>
          rect.left < other.right + horizontalGap && rect.right > other.left - horizontalGap &&
          top < other.bottom + verticalGap && bottom > other.top - verticalGap))) {
          const distance = Math.max(zoom, bottom - overlap.top + verticalGap);
          lift += distance;
          top -= distance;
          bottom -= distance;
        }
        bubble.style.setProperty("--speech-lift", `${lift / zoom}px`);
        occupied.push({ left: rect.left, right: rect.right, top, bottom });
      });
    });
    onLayoutChange();
  }

  new ResizeObserver(arrangeSpeechBubbles).observe(viewport);
  document.fonts.ready.then(arrangeSpeechBubbles);

  // Background tabs can suspend timers; re-check the 24-hour cutoff when returning.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshHouseMessages();
  });
  window.addEventListener("pageshow", refreshHouseMessages);

  function houseElement(house, name, own, uid) {
    const type = HOUSE_TYPES.find((item) => item.id === house.type);
    const element = document.createElement(own ? "button" : "div");
    element.className = own ? "placed-house own-house" : "placed-house resident-house";
    element.dataset.ownerId = uid || "";
    const trigger = own ? element : document.createElement("button");
    trigger.type = "button";
    if (own) {
      trigger.disabled = mode === "move";
      trigger.setAttribute("aria-label", `私の家、${type.name}、${houseLocation(house)}、家に入る`);
      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.addEventListener("click", (event) => {
        event.stopPropagation();
        if (!mode && !event.target.closest(".house-speech")) onOwnHouseSelect(house);
      });
    } else {
      trigger.className = "resident-house-trigger";
      trigger.disabled = Boolean(mode);
      trigger.setAttribute("aria-label", `${name}の家、プロフィールを見る`);
      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.addEventListener("click", () => onResidentSelect(uid, house));
      element.appendChild(trigger);
      if (onGift) element.append(mapGiftButton({ id: uid, name, kind: "player" }, onGift));
    }
    appendHouseArt(trigger, house, name);
    addSpeechBubble(element);
    positionElement(element, house);
    return element;
  }

  function mountSpaceImage(image, src) {
    const space = document.getElementById("space-view-content");
    if (space?.classList.contains("assets-ready")) {
      image.src = src;
      return;
    }
    image.dataset.src = src;
    image.dataset.defer = "space";
  }

  function appendHouseArt(container, house, name) {
    const label = document.createElement("span");
    label.className = "house-nameplate";
    label.textContent = `${name}の家`;
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    mountSpaceImage(image, `./images/${house.type}.webp`);
    image.style.transform = house.flipped ? "scaleX(-1)" : "";
    container.append(label, image);
  }

  document.querySelectorAll(".stratum-layer").forEach((layer, index) => {
    const ground = document.createElement("div");
    ground.className = "house-ground";
    ground.dataset.houseLayerArea = String(index + 1);
    ground.addEventListener("click", (event) => {
      if (!mode || event.target.closest(".placed-house")) return;
      const { x, y } = groundPosition(ground, event.clientX, event.clientY);
      placeHouse(index + 1, x, y);
    });
    ground.addEventListener("keydown", (event) => {
      if (!mode || event.target !== ground || !["Enter", " "].includes(event.key)) return;
      event.preventDefault();
      const view = viewport.getBoundingClientRect();
      const { x, y } = groundPosition(ground, view.left + view.width / 2, view.top + view.height / 2);
      placeHouse(index + 1, x, y);
    });
    layer.appendChild(ground);
    grounds.push(ground);
  });

  function render() {
    const house = houses[0];
    if (mode === "move" && house) {
      movePreview.replaceChildren();
      appendHouseArt(movePreview, house, ownerName());
    } else {
      movePreview.remove();
    }
    wrapper.classList.toggle("is-placing-house", Boolean(mode));
    grounds.forEach((ground, index) => {
      ground.replaceChildren();
      ground.tabIndex = mode ? 0 : -1;
      ground.setAttribute("role", mode ? "button" : "group");
      ground.setAttribute("aria-label", `第${index + 1}層${mode ? "に家を置く。クリックで位置を選ぶか、Enterで中央に置けます" : "の住人の家"}`);
      residents.filter((resident) => resident.house.layer === index + 1).forEach((resident) => {
        ground.appendChild(houseElement(resident.house, resident.name, false, resident.uid));
      });
      if (house?.layer === index + 1) ground.appendChild(houseElement(house, ownerName(), true, ownerId()));
    });
    arrangeSpeechBubbles();
    ["house-move", "house-remove", "space-go-home"].forEach((id) => {
      byId(id).disabled = !house || Boolean(mode);
    });
    byId("house-add").disabled = Boolean(mode);
    byId("house-add-label").textContent = house ? "家を着せ替える" : "家を作る";
    byId("house-cancel").hidden = !mode;
    byId("house-retry").hidden = !hasSaveError;
    const preview = byId("house-preview-image");
    previewEnter.hidden = !house;
    previewEnter.disabled = Boolean(mode) || !getHouseInterior(house);
    byId("house-preview-empty").hidden = Boolean(house);
    if (house) {
      preview.src = `./images/${house.type}.webp`;
      preview.alt = HOUSE_TYPES.find((type) => type.id === house.type).name;
      preview.style.transform = house.flipped ? "scaleX(-1)" : "";
    } else {
      preview.removeAttribute("src");
      preview.alt = "";
    }
    byId("house-save-note").hidden = canSave();
  }

  function save() {
    const version = ++revision;
    const result = onChange(houses.map((house) => ({ ...house })), saveQueue);
    saveQueue = Promise.resolve(result).catch(() => { });
    Promise.resolve(result).then(() => {
      if (version !== revision) return;
      hasSaveError = false;
      render();
    }).catch(() => {
      if (version !== revision) return;
      hasSaveError = true;
      render();
    });
  }

  function finishChange() {
    mode = null;
    pendingType = null;
    render();
    save();
  }

  function placeHouse(layer, x, y) {
    if (mode === "move" && houses[0]) {
      Object.assign(houses[0], { layer, x, y });
      finishChange();
    } else if (mode === "add" && pendingType && !houses.length) {
      houses = [{ id: newSpaceId(), type: pendingType, layer, x, y, flipped: false }];
      finishChange();
    }
  }

  function openPicker() {
    mode = null;
    pendingType = null;
    const hasHouse = houses.length > 0;
    byId("house-picker-title").textContent = hasHouse ? "家のデザインを変えよう" : "どの家にしよう？";
    byId("house-picker-description").hidden = hasHouse;
    render();
    picker.showModal();
  }

  HOUSE_TYPES.forEach((type) => {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "house-type-option";
    option.dataset.houseType = type.id;
    option.setAttribute("aria-label", type.name);
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    mountSpaceImage(image, `./images/${type.id}.webp`);
    option.append(image);
    option.addEventListener("click", () => {
      picker.close();
      if (houses[0]) {
        houses[0].type = type.id;
        finishChange();
      } else {
        pendingType = type.id;
        mode = "add";
        render();
        onPlacementStart();
        grounds.find((ground) => {
          const rect = ground.getBoundingClientRect();
          return rect.bottom > viewport.getBoundingClientRect().top && rect.top < viewport.getBoundingClientRect().bottom;
        })?.focus({ preventScroll: true });
      }
    });
    byId("house-picker-options").appendChild(option);
  });

  function cancel() {
    mode = null;
    pendingType = null;
    render();
  }

  function startMove(event) {
    if (mode || !houses[0]) return;
    mode = "move";
    render();
    onPlacementStart();
    if (event.detail > 0) followMovePointer(event);
    viewport.focus({ preventScroll: true });
  }

  byId("house-add").addEventListener("click", openPicker);
  previewEnter.addEventListener("click", () => onOwnHouseSelect(houses[0]));
  byId("house-picker-close").addEventListener("click", () => picker.close());
  picker.addEventListener("click", (event) => { if (event.target === picker) picker.close(); });
  byId("house-move").addEventListener("click", (event) => {
    startMove(event);
    viewport.querySelector(".own-house")?.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });
  });
  byId("house-remove").addEventListener("click", () => {
    houses = [];
    finishChange();
  });
  byId("house-cancel").addEventListener("click", cancel);
  byId("house-retry").addEventListener("click", save);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && mode) cancel(); });
  render();

  return {
    render(value) { houses = normalizeSpaceHouses(value); render(); },
    renderResidents(users, uid) {
      residents = users.filter((user) => user.id !== uid).flatMap((user) => {
        const [house] = normalizeSpaceHouses(user.spaceHouses);
        return house ? [{ house, uid: user.id, name: String(user.nickname || "地底の住人") }] : [];
      });
      render();
    },
    renderMessages(posts) {
      recentPosts = posts;
      refreshHouseMessages();
    },
    reset() {
      revision += 1;
      houses = [];
      residents = [];
      recentPosts = [];
      houseMessages = new Map();
      clearTimeout(messageExpiryTimer);
      messageExpiryTimer = null;
      mode = null;
      pendingType = null;
      hasSaveError = false;
      saveQueue = Promise.resolve();
      picker.close();
      render();
      viewport.scrollTo({ left: 0, top: 0 });
    },
    cancel() { if (mode) cancel(); if (picker.open) picker.close(); },
  };
}

const AVATAR_PRESETS = {
  pink: { label: "ピンク", color: "#f2a6b8" },
  green: { label: "グリーン", color: "#9ed18b" },
  cream: { label: "クリーム", color: "#ecd9b5" },
  purple: { label: "パープル", color: "#b89fd9" },
  orange: { label: "オレンジ", color: "#f4ad7b" },
  chippy: { label: "CHIPPY", color: "#9ed18b", src: "./images/green.webp" },
  simpy: { label: "SIMPY", color: "#f2a6b8", src: "./images/pink.webp" },
  nasupy: { label: "NASUPY", color: "#b89fd9", src: "./images/purple.webp" },
  hitopy: { label: "HITOPY", color: "#ecd9b5", src: "./images/white.webp" },
  stappy: { label: "STAPPY", color: "#9ed8e5", src: "./images/stappy.webp" },
  zarpy: { label: "ZARPY", color: "#f4d889", src: "./images/zarppy.webp" },
  deepy: { label: "DEEPY", color: "#f4ad7b", src: "./images/deepy-2.webp" },
};
const AVATAR_FILE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_AVATAR_FILE_SIZE = 10 * 1024 * 1024;
const MAX_AVATAR_DATA_LENGTH = 64000;
const AVATAR_IMAGE_DATA =
  /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

function isAvatarImage(data) {
  return (
    typeof data === "string" &&
    data.length <= MAX_AVATAR_DATA_LENGTH &&
    AVATAR_IMAGE_DATA.test(data)
  );
}

export function avatarPresetKey(avatarKey) {
  return typeof avatarKey === "string" &&
    Object.hasOwn(AVATAR_PRESETS, avatarKey)
    ? avatarKey
    : "pink";
}

function getAvatarSvg(color, size) {
  return `
    <svg viewBox="0 0 36 36" width="${size}" height="${size}" aria-hidden="true">
      <circle cx="18" cy="18" r="18" fill="${color}" />
    </svg>
  `;
}

export function renderAvatar(container, { avatar, avatarImage }, size) {
  const preset = AVATAR_PRESETS[avatarPresetKey(avatar)];
  const uploaded = isAvatarImage(avatarImage);
  const source = uploaded ? avatarImage : preset.src;
  if (!source) {
    container.innerHTML = getAvatarSvg(preset.color, size);
    return;
  }

  if (container.querySelector("img")?.getAttribute("src") === source) return;
  const image = new Image(size, size);
  image.alt = "";
  image.addEventListener(
    "error",
    () => {
      if (container.contains(image)) {
        container.innerHTML = getAvatarSvg(preset.color, size);
      }
    },
    { once: true },
  );
  image.src = source;
  if (uploaded) {
    image.className = "avatar-image";
    container.replaceChildren(image);
  } else {
    const frame = document.createElement("span");
    frame.className = "avatar-image-preset";
    frame.dataset.character = avatar;
    frame.append(image);
    container.replaceChildren(frame);
  }
}

// 日本時間の日付が変わると、次に交流スペースを訪れた際にもう一度抽選する。
const NPC_MAIL_CHANCE = 0.30;
const SPACE_ITEM_RESPAWN_MS = 2 * 60 * 1000;
// 地層内での横・縦の割合。家やNPCと重なるときは次の候補を探す。
const SPACE_ITEM_SPOTS = [
  [0.34, 0.50], [0.45, 0.64], [0.56, 0.48], [0.67, 0.62],
  [0.38, 0.70], [0.51, 0.56], [0.62, 0.70], [0.71, 0.42],
  [0.28, 0.59], [0.52, 0.73], [0.60, 0.59], [0.46, 0.42],
];
// 増減するときは Firestore の spaceGifts のアイテム ID も更新する。
// layer があるアイテムだけ地層に出す。
const SPACE_COLLECTIBLES = [
  { id: "crystal", name: "ポラニ", image: "./images/chippy-crystal.webp" },
  { id: "soil", name: "ズグラッタ", image: "./images/chippy-soil.webp", layer: 1 },
  { id: "leaf", name: "ニョ", image: "./調合ゲーム素材/nasupy-item03.webp", layer: 1 },
  { id: "stump", name: "ベッカ", image: "./調合ゲーム素材/nasupy-item04.webp", layer: 1 },
  { id: "flower", name: "モニ", image: "./images/chippy-flower.webp", layer: 2 },
  { id: "mushroom", name: "ニョルピ", image: "./調合ゲーム素材/nasupy-item01.webp", layer: 2 },
  { id: "bucket", name: "ザピル", image: "./調合ゲーム素材/nasupy-item02.webp", layer: 2 },
  { id: "bottle", name: "ヌム", image: "./調合ゲーム素材/nasupy-item05.webp", layer: 2 },
  { id: "fruit", name: "ペルカ", image: "./images/chippy-fruit.webp", layer: 3 },
  { id: "lamp", name: "ピピピピピコ", image: "./調合ゲーム素材/nasupy-item06.webp", layer: 3 },
];
// ストーリークリアでもらうアイテム。地層には出さず、アイテムボックスにだけ入る。
const STORY_REWARD_ITEMS = [
  { id: "water-melody", name: "ミュルカ", image: "./images/melody/sheet-music-water02.webp" },
  { id: "plant-medicine", name: "ピュラ", image: "./調合ゲーム素材/nasupy-success.webp" },
];
const ACTIVITY_REWARD_IDS = new Map([
  ["camera", ["flower", "lamp", "fruit"]],
  ["diagnosis", ["leaf", "mushroom"]],
]);
const SPACE_ITEMS_BY_ID = new Map(
  [...SPACE_COLLECTIBLES, ...STORY_REWARD_ITEMS].map((item) => [item.id, item]),
);

const ROOM_ITEMS_BY_ID = new Map(SPACE_ITEMS_BY_ID);
ROOM_ITEMS_BY_ID.set(FRIENDSHIP_BADGE.id, FRIENDSHIP_BADGE);

// friendshipBadges は友情報酬の累計。部屋に飾った分だけ使用可能数から引く。
function availableBadges(data, layout = roomEntries(data, ROOM_ITEMS_BY_ID)) {
  const total = Number.isSafeInteger(data.friendshipBadges) ? data.friendshipBadges : 0;
  return total - layout.filter(piece => piece.id === FRIENDSHIP_BADGE.id).length;
}

function remainingRoomInventory(data, before, after) {
  const regular = piece => piece.id !== FRIENDSHIP_BADGE.id;
  return remainingItems(spaceInventory(data), before.filter(regular), after.filter(regular));
}

export function getActivityRewardItem(id) {
  // 受け取り前の水晶と友情ポイントの星は、地底の果実に置き換える。
  const rewardId = id === "crystal" || id === "star" ? "fruit" : id;
  return SPACE_COLLECTIBLES.find((item) => item.id === rewardId);
}

function rollActivityRewardItem(source) {
  const ids = ACTIVITY_REWARD_IDS.get(source);
  if (!ids) return;
  return SPACE_ITEMS_BY_ID.get(ids[Math.floor(Math.random() * ids.length)]);
}

export const STORY_CLEAR_REWARDS = {
  chippy: {
    itemId: "crystal",
    name: "ポラニ",
    image: "./images/chippy-crystal.webp",
    character: "./images/green.webp",
    bubble: "#4c7a34",
    bubbleImage: "./images/chippy-hukidasi.webp",
    bubbleAlt: "クリア！",
  },
  simpy: {
    itemId: "water-melody",
    name: "ミュルカ",
    image: "./images/melody/sheet-music-water02.webp",
    character: "./images/pink.webp",
    bubble: "#d45d7a",
    bubbleImage: "./images/shimpy-hukidasi.webp",
    bubbleAlt: "ギチギチ〜♪",
  },
  nasupy: {
    itemId: "plant-medicine",
    name: "ピュラ",
    image: "./調合ゲーム素材/nasupy-success.webp",
    character: "./images/purple.webp",
    bubble: "#7a3478",
    bubbleImage: "./images/nasupy-hukidasi.webp",
    bubbleAlt: "アリガトウ！",
  },
  hitopy: {
    itemId: "soil",
    name: "ズグラッタ",
    image: "./images/chippy-soil.webp",
    character: "./images/white.webp",
    bubble: "#6a7eab",
    bubbleImage: "./images/hitopy-hukidasi.webp",
    bubbleAlt: "トンカントン！",
  },
};

function storyRewardClaims(data) {
  const value = data?.storyRewardsClaimed;
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const claims = {};
  for (const key of Object.keys(STORY_CLEAR_REWARDS)) {
    if (value[key] === true) claims[key] = true;
  }
  return claims;
}

function itemIds(value) {
  return Array.isArray(value) ? value.filter((id) => typeof id === "string") : [];
}

function spaceInventory(data) {
  const inventory = Array.isArray(data.spaceInventory) ? data.spaceInventory : data.spaceItems;
  return itemIds(inventory).filter((id) => id !== "star" && id !== "amber-ore");
}

function createSpaceItems(view, viewport, getSession, isCurrentSession, onSpaceProgressChange, getResident, openBoardReply) {
  const dialog = document.getElementById("space-item-box");
  const open = document.getElementById("space-item-box-open");
  const title = dialog.querySelector("#space-item-box-title");
  const boxArt = dialog.querySelector(".space-post-art");
  const list = dialog.querySelector("#space-item-box-list");
  const empty = dialog.querySelector("#space-item-box-empty");
  const status = document.getElementById("space-item-status");
  const giftRecipient = dialog.querySelector("#space-gift-recipient");
  let giftLogin = dialog.querySelector("#space-gift-login");
  const giftStatus = dialog.querySelector("#space-gift-status");
  const mailbox = document.getElementById("space-mailbox");
  const mailOpen = document.getElementById("space-mailbox-open");
  const mailList = mailbox.querySelector("#space-mail-list");
  const mailStatus = mailbox.querySelector("#space-mail-status");
  const mailCount = document.getElementById("space-mail-count");

  // キャッシュに残った旧版の HTML にも対応する。
  if (!giftLogin) {
    dialog.classList.add("space-item-panel");
    title.parentElement.classList.add("space-item-panel-heading");
    list.classList.add("space-item-scroll");
    const messages = document.createElement("div");
    messages.className = "space-chest-empty";
    giftLogin = document.createElement("p");
    giftLogin.id = "space-gift-login";
    giftLogin.textContent = "地底人や他のプレイヤーにアイテムを贈るには\n登録してログインしてね！";
    empty.replaceWith(messages);
    messages.append(empty, giftLogin);
  }
  if (!mailbox.classList.contains("space-item-panel")) {
    mailbox.classList.add("space-item-panel");
    mailbox.querySelector(".space-post-heading").className = "space-item-panel-heading";
    mailList.classList.add("space-item-scroll");
    mailbox.append(mailStatus);
  }

  const layers = [...viewport.querySelectorAll(".stratum-layer")];
  const pending = new Map();
  let inventoryWrites = Promise.resolve();
  let giftTarget = null;
  let roomPicker = null;
  let sending = null;
  let claiming = null;
  let mail = [];
  let replies = [];
  let replyError = "";
  let unsubscribeReplies = null;
  let mailMessage = "";
  let mailFeedback = "";
  let unsubscribeMail = null;
  let mailSession = null;
  let layoutFrame = 0;
  let respawnTimer = 0;

  function changeInventory(session, change, relatedDocument) {
    const job = inventoryWrites.then(async () => {
      if (!isCurrentSession(session)) return null;
      const fields = session.canSave
        ? await runTransaction(db, async (transaction) => {
          const profile = doc(db, "users", session.uid);
          const [snapshot, relatedSnapshot] = await Promise.all([
            transaction.get(profile),
            relatedDocument && transaction.get(relatedDocument),
          ]);
          if (!isCurrentSession(session)) return null;
          const update = await change(snapshot.data() || {}, transaction, relatedSnapshot?.data());
          if (update) transaction.set(profile, update, { merge: true });
          return update;
        })
        : await change(getSession().data);
      if (!fields || !isCurrentSession(session)) return null;
      onSpaceProgressChange(fields);
      return fields;
    });
    inventoryWrites = job.catch(() => { });
    return job;
  }

  function itemImage(item, defer = false) {
    const image = document.createElement("img");
    image.alt = "";
    image.draggable = false;
    if (defer) {
      image.dataset.src = item.image;
      image.dataset.defer = "space";
    } else {
      image.src = item.image;
    }
    return image;
  }

  const mapItems = SPACE_COLLECTIBLES.flatMap((item, index) => {
    if (!item.layer) return [];
    const button = document.createElement("button");
    button.className = "space-map-item";
    button.type = "button";
    button.hidden = true;
    button.setAttribute("aria-label", `${item.name}をひろう`);
    button.title = `${item.name}をひろう`;
    button.append(itemImage(item, true));
    button.addEventListener("click", () => pickup(item, button));
    layers[item.layer - 1].append(button);
    const offset = index % 4;
    const spots = [...SPACE_ITEM_SPOTS.slice(offset), ...SPACE_ITEM_SPOTS.slice(0, offset)];
    return [{ item, button, spots }];
  });

  function renderBox() {
    const session = getSession();
    const counts = new Map();
    for (const id of roomPicker?.available ?? spaceInventory(session.data)) {
      if (SPACE_ITEMS_BY_ID.has(id)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const badges = availableBadges(session.data, roomPicker?.layout);
    if (!giftTarget && badges > 0) counts.set(FRIENDSHIP_BADGE.id, badges);
    const hasItems = counts.size > 0;
    const blocked = Boolean(giftTarget) && !session.canSave;
    dialog.classList.toggle("is-gifting", Boolean(giftTarget));
    boxArt.src = giftTarget ? "images/present-icon.svg" : "images/treasure-box-icon.svg";
    title.textContent = giftTarget ? "プレゼントを贈る" : "アイテムボックス";
    giftRecipient.hidden = !giftTarget || !hasItems;
    giftRecipient.textContent = giftTarget ? `${giftTarget.name}に贈るアイテムを選んでね！` : "";
    list.hidden = !hasItems;
    empty.hidden = hasItems;
    empty.textContent = giftTarget
      ? "贈れるアイテムがありません。"
      : "アイテムボックスは空です。\nアイテムを集めてみよう！";
    giftLogin.hidden = hasItems || !blocked;
    const rows = document.createDocumentFragment();
    for (const [id, count] of counts) {
      const item = ROOM_ITEMS_BY_ID.get(id);
      const row = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = !giftTarget && count > 1 ? `${item.name} ×${count}` : item.name;
      row.append(itemImage(item), label);
      if (roomPicker) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "space-chest-place";
        button.setAttribute("aria-label", label.textContent + "を飾る");
        button.addEventListener("click", () => {
          if (!dialog.open || !roomPicker) return;
          dialog.close();
          roomPicker.select(id);
        });
        row.append(button);
      } else if (giftTarget) {
        const button = document.createElement("button");
        button.className = "space-item-action";
        button.type = "button";
        button.textContent = "贈る";
        button.setAttribute("aria-label", `${item.name}を贈る`);
        button.disabled = Boolean(sending) || blocked;
        button.addEventListener("click", () => sendGift(item));
        row.append(button);
      }
      rows.append(row);
    }
    list.replaceChildren(rows);
  }

  function updateLayout() {
    if (layoutFrame) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = 0;
      clearTimeout(respawnTimer);
      if (view.hidden || !viewport.clientWidth) return;
      const gap = 12 * getMapZoom(viewport);
      const respawns = getSession().data.spaceItemRespawns || {};
      const now = Date.now();
      let nextRespawn = Infinity;
      const occupied = [...viewport.querySelectorAll(".culture-plaza, .culture-bubble, .placed-house, .house-speech, .space-npc-marker:not([hidden])")]
        .map((node) => node.getBoundingClientRect())
        .filter((rect) => rect.width && rect.height);
      for (const { item, button, spots } of mapItems) {
        const deadline = respawns[item.id];
        const coolingDown = Number.isFinite(deadline) && deadline > now;
        if (coolingDown) nextRespawn = Math.min(nextRespawn, deadline);
        button.hidden = coolingDown || pending.has(item.id);
        if (button.hidden) continue;
        button.hidden = !spots.some(([x, y]) => {
          button.style.left = `${x * 100}%`;
          button.style.top = `${y * 100}%`;
          const rect = button.getBoundingClientRect();
          if (occupied.some((other) => overlaps(rect, other, gap))) return false;
          occupied.push(rect);
          return true;
        });
      }
      if (nextRespawn !== Infinity) {
        respawnTimer = setTimeout(updateLayout, Math.min(nextRespawn - now, SPACE_ITEM_RESPAWN_MS));
      }
    });
  }

  function render() {
    updateLayout();
    if (dialog.open) renderBox();
  }

  function showPickupStatus(message, item) {
    if (view.hidden) return;
    const notice = document.createElement("span");
    notice.className = "space-item-notice";
    if (item) {
      const image = itemImage(item);
      image.alt = item.name;
      notice.append(image);
    }
    notice.append(message);
    notice.addEventListener("animationend", () => notice.remove(), { once: true });
    status.replaceChildren(notice);
  }

  async function pickup(item, button) {
    const session = getSession();
    if (!session.uid || !isCurrentSession(session) || button.hidden || pending.has(item.id)) return;
    pending.set(item.id, session);
    if (document.activeElement === button) open.focus({ preventScroll: true });
    button.hidden = true;
    try {
      const result = await changeInventory(session, (data) => {
        const respawns = data.spaceItemRespawns || {};
        const now = Date.now();
        const deadline = respawns[item.id];
        if (Number.isFinite(deadline) && deadline > now) return { spaceItemRespawns: respawns };
        return {
          spaceItemRespawns: { ...respawns, [item.id]: now + SPACE_ITEM_RESPAWN_MS },
          spaceInventory: [...spaceInventory(data), item.id],
        };
      });
      if (result?.spaceInventory) {
        showPickupStatus("をひろいました！", item);
      } else if (result) {
        showPickupStatus("このアイテムはもうすぐまた見つかるよ。");
      }
    } catch (error) {
      console.error("アイテムの保存エラー:", error);
      if (isCurrentSession(session)) showPickupStatus("保存できませんでした。もう一度ひろってね。");
    } finally {
      if (pending.get(item.id) === session) {
        pending.delete(item.id);
        render();
      }
    }
  }

  async function sendGift(item) {
    const session = getSession();
    const recipient = giftTarget;
    if (sending || !recipient || !session.canSave || !isCurrentSession(session) || recipient.id === session.uid) return;
    sending = session;
    giftStatus.textContent = "プレゼントを贈っています…";
    renderBox();
    try {
      const letter = recipient.kind === "player" ? doc(collection(db, "spaceGifts")) : null;
      const result = await changeInventory(session, (data, transaction) => {
        const inventory = spaceInventory(data);
        // Keep the oldest copy in place so the stack stays in acquisition order.
        const index = inventory.lastIndexOf(item.id);
        if (index < 0) return null;
        inventory.splice(index, 1);
        if (letter) {
          transaction.set(letter, {
            senderId: session.uid,
            senderName: data.nickname || "地底の住人",
            recipientId: recipient.id,
            itemId: item.id,
            createdAt: serverTimestamp(),
            claimedAt: null,
          });
        }
        transaction.update(doc(db, "spaceStats", "gifts"), { count: increment(1) });
        return { spaceInventory: inventory, spaceGiftOperation: letter?.id ?? "npc-gift" };
      });
      if (!isCurrentSession(session) || giftTarget !== recipient) return;
      giftStatus.textContent = result
        ? `${recipient.name}に${item.name}を贈りました！`
        : "そのアイテムはもう持っていません。";
      if (result && recipient.kind === "npc") {
        giftStatus.textContent += `\n${recipient.name}が喜んでいるよ！`;
      }
    } catch (error) {
      console.error("プレゼントの送信エラー:", error);
      if (isCurrentSession(session) && giftTarget === recipient) {
        giftStatus.textContent = "プレゼントを贈れませんでした。もう一度試してね。";
      }
    } finally {
      if (sending === session) {
        sending = null;
        if (dialog.open) renderBox();
      }
    }
  }

  function dismissMailRow(row) {
    if (row.classList.contains("is-dismissing")) return;
    row.classList.add("is-dismissing");
    row.inert = true;
    const height = `${row.getBoundingClientRect().height}px`;
    const animation = row.animate([
      { opacity: 1, height },
      { opacity: 0, height, offset: 0.45 },
      { opacity: 0, height: "0px", borderWidth: "0px" },
    ], { duration: 300, easing: "ease-in-out", fill: "forwards" });
    const finish = () => {
      if (row.parentElement !== mailList) return;
      row.remove();
      renderMail();
    };
    animation.finished.then(finish, finish);
  }

  function showReply({ post, id }) {
    const session = getSession();
    if (!isCurrentSession(session) || !session.canSave) return;
    mailbox.close();
    openBoardReply(post);
    if (!post.npcReplyUnread) return;
    updateDoc(doc(db, "posts", id), { npcReplyUnread: false }).catch((error) => {
      if (!isCurrentSession(session) || error.code === "not-found") return;
      console.error("返信の既読保存エラー:", error);
      mailFeedback = "既読にできませんでした。もう一度試してね。";
      renderMail();
    });
  }

  function refreshMailAvatars() {
    if (!mailbox.open) return;
    for (const avatar of mailList.querySelectorAll("[data-sender-uid]")) {
      renderAvatar(avatar, getResident(avatar.dataset.senderUid) || {}, 32);
    }
  }

  function renderMail() {
    const gifts = mail.filter((letter) => !letter.claimedAt);
    const pendingCount = gifts.length + replies.filter(({ post }) => post.npcReplyUnread).length;
    mailCount.hidden = pendingCount === 0;
    mailCount.textContent = pendingCount ? String(pendingCount) : "";
    mailOpen.setAttribute("aria-label", pendingCount ? `メールボックス（未読・未受取${pendingCount}件）` : "メールボックス");
    if (!mailbox.open) return;
    const letters = [...gifts, ...replies];
    letters.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
    const claimedIds = new Set(mail.filter((letter) => letter.claimedAt).map((letter) => letter.id));
    const dismissing = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? []
      : [...mailList.children].filter((row) => claimedIds.has(row.dataset.letterId));
    mailStatus.textContent = (claiming ? "受け取り中…" : mailFeedback) || mailMessage || replyError ||
      (letters.length || dismissing.length ? "" : "届いたメールはまだありません。");
    if (dismissing.length) {
      dismissing.forEach(dismissMailRow);
      return;
    }
    mailList.hidden = letters.length === 0;
    mailList.replaceChildren(...letters.map((letter) => {
      const row = document.createElement("li");
      const icon = document.createElement("span");
      icon.className = "space-mail-icon";
      const avatar = document.createElement("span");
      avatar.className = "space-mail-avatar";
      const label = document.createElement("span");
      const sender = document.createElement("small");
      sender.textContent = `${letter.senderKind === "npc" ? "地底人・" : ""}${letter.senderName || "地底の住人"}から`;
      label.append(sender);
      const button = document.createElement("button");
      button.className = "space-item-action";
      button.type = "button";
      button.disabled = Boolean(claiming);
      if (letter.reply) {
        const suffix = document.createElement("span");
        suffix.textContent = "が届きました";
        label.append("返信", suffix);
        button.textContent = "返信を見る";
        button.addEventListener("click", () => showReply(letter));
      } else {
        row.dataset.letterId = letter.id;
        const item = SPACE_ITEMS_BY_ID.get(letter.itemId);
        icon.dataset.item = item.id;
        icon.append(itemImage(item));
        avatar.classList.add("is-gift-sender");
        label.append(item.name);
        button.textContent = "受け取る";
        button.addEventListener("click", () => claimGift(letter, item));
      }
      if (letter.senderKind === "npc") {
        avatar.append(createNpcAvatar(NPC_AVATARS.get(letter.senderId)));
      } else {
        avatar.dataset.senderUid = letter.senderId;
      }
      icon.append(avatar);
      row.append(icon, label);
      row.append(button);
      return row;
    }));
    refreshMailAvatars();
  }

  async function checkNpcDelivery(session) {
    const day = Math.floor((Date.now() + 9 * 3600000) / 86400000);
    if (session.data.spaceNpcMailDay >= day) return;
    const delivers = Math.random() < NPC_MAIL_CHANCE;
    const npc = CHARACTERS[Math.floor(Math.random() * CHARACTERS.length)];
    const item = SPACE_COLLECTIBLES[Math.floor(Math.random() * SPACE_COLLECTIBLES.length)];
    try {
      await changeInventory(session, (profile, transaction) => {
        if (profile.spaceNpcMailDay >= day) return null;
        if (delivers) {
          const letter = doc(db, "spaceGifts", `npc:${session.uid}:${day}`);
          transaction.update(doc(db, "spaceStats", "gifts"), { count: increment(1) });
          transaction.set(letter, {
            senderKind: "npc", senderId: npc.id, senderName: npc.name,
            recipientId: session.uid, itemId: item.id,
            createdAt: serverTimestamp(), claimedAt: null,
          });
        }
        return { spaceNpcMailDay: day };
      });
    } catch (error) {
      console.error("地底人のプレゼント配達エラー:", error);
    }
  }

  function startMail({ checkDelivery = false } = {}) {
    if (mailSession && !isCurrentSession(mailSession)) resetMail();
    const session = getSession();
    if (!session.canSave || !isCurrentSession(session)) {
      mailMessage = "メールボックスを使うには\n登録してログインしてね！";
      renderMail();
      return;
    }
    if (checkDelivery) void checkNpcDelivery(session);
    if (unsubscribeMail) return;
    mailMessage = "読み込み中…";
    mailSession = session;
    // 投稿をそのまま通知として扱い、既読後も原文が削除されるまで一覧に残す。
    unsubscribeReplies = onSnapshot(
      query(collection(db, "posts"), where("uid", "==", session.uid), where("npcReplyUnread", "in", [true, false])),
      (snapshot) => {
        if (!isCurrentSession(session)) return;
        replies = [];
        snapshot.forEach((entry) => {
          const post = { ...entry.data({ serverTimestamps: "estimate" }), id: entry.id };
          const reply = getNpcBoardReply(post);
          if (!reply) return;
          replies.push({
            id: entry.id, post, reply, createdAt: post.createdAt,
            senderKind: "npc", senderId: reply.characterId, senderName: reply.nickname,
          });
        });
        renderMail();
      },
      (error) => {
        if (!isCurrentSession(session)) return;
        console.error("返信の読み込みエラー:", error);
        replyError = "返信を読み込めませんでした。";
        renderMail();
      },
    );
    unsubscribeMail = onSnapshot(
      query(collection(db, "spaceGifts"), where("recipientId", "==", session.uid)),
      (snapshot) => {
        if (!isCurrentSession(session)) return;
        mail = [];
        snapshot.forEach((entry) => {
          const letter = entry.data();
          if (SPACE_ITEMS_BY_ID.has(letter.itemId)) {
            mail.push({ ...letter, id: entry.id });
          }
        });
        if (mailMessage === "読み込み中…") mailMessage = "";
        renderMail();
      },
      (error) => {
        if (!isCurrentSession(session)) return;
        console.error("メールボックスの読み込みエラー:", error);
        mailMessage = "メールボックスを読み込めませんでした。";
        renderMail();
      },
    );
    renderMail();
  }

  async function claimGift(letter, item) {
    const session = getSession();
    if (claiming || !session.canSave || !isCurrentSession(session) || letter.claimedAt) return;
    claiming = session;
    renderMail();
    try {
      const reference = doc(db, "spaceGifts", letter.id);
      const result = await changeInventory(session, (data, transaction, current) => {
        if (!current || current.recipientId !== session.uid || current.claimedAt || current.itemId !== item.id) return null;
        transaction.update(reference, { claimedAt: serverTimestamp() });
        return { spaceInventory: [...spaceInventory(data), item.id], spaceGiftOperation: letter.id };
      }, reference);
      if (!isCurrentSession(session)) return;
      if (result) mail = mail.map((entry) => entry.id === letter.id ? { ...entry, claimedAt: true } : entry);
      mailFeedback = result ? `${item.name}を受け取りました！` : "このプレゼントは受け取り済みです。";
      render();
    } catch (error) {
      console.error("プレゼントの受け取りエラー:", error);
      if (isCurrentSession(session)) mailFeedback = "受け取れませんでした。もう一度試してね。";
    } finally {
      if (claiming === session) {
        claiming = null;
        renderMail();
      }
    }
  }

  function openBox(recipient = null, picker = null) {
    if (dialog.open) return;
    roomPicker = picker;
    giftTarget = recipient;
    const session = getSession();
    const hasItems = spaceInventory(session.data).some((id) => SPACE_ITEMS_BY_ID.has(id));
    giftStatus.textContent = recipient && !session.canSave && hasItems
      ? "プレゼントを贈るには登録してログインしてね。"
      : "";
    renderBox();
    dialog.showModal();
    list.scrollTop = 0;
  }

  dialog.addEventListener("close", () => {
    if (!dialog.open) roomPicker = null;
  });
  open.addEventListener("click", () => openBox());
  mailOpen.addEventListener("click", () => {
    if (mailbox.open) return;
    mailFeedback = "";
    mailList.replaceChildren();
    mailbox.showModal();
    startMail({ checkDelivery: true });
    renderMail();
    mailList.scrollTop = 0;
  });

  function close() {
    cancelAnimationFrame(layoutFrame);
    layoutFrame = 0;
    clearTimeout(respawnTimer);
    dialog.close();
    mailbox.close();
    status.replaceChildren();
  }

  function resetMail() {
    unsubscribeReplies?.();
    unsubscribeReplies = null;
    replies = [];
    replyError = "";
    unsubscribeMail?.();
    unsubscribeMail = null;
    mailSession = null;
    mail = [];
    mailMessage = "";
    mailFeedback = "";
    renderMail();
  }

  return {
    render, updateLayout, close, startMail, refreshMailAvatars, changeInventory,
    openGift: openBox,
    openForRoom(before, layout, select) {
      const available = remainingRoomInventory(getSession().data, before, layout) || [];
      openBox(null, { available, layout, select });
    },
    // カメラと地底人診断の報酬。ストーリーと違い、出るアイテムは毎回ランダム。
    awardRandomItem(source) {
      const item = rollActivityRewardItem(source);
      if (!item) return;
      const saved = changeInventory(getSession(), (data) => ({
        spaceInventory: [...spaceInventory(data), item.id],
      })).then((fields) => {
        if (fields && dialog.open) renderBox();
        return Boolean(fields);
      });
      return { item, saved };
    },
    rollRandomItem: rollActivityRewardItem,
    saveItems(items) {
      const ids = items.map((item) => item.id).filter((id) => SPACE_ITEMS_BY_ID.has(id));
      if (!ids.length) return Promise.resolve(false);
      return changeInventory(getSession(), (data) => ({
        spaceInventory: [...spaceInventory(data), ...ids],
      })).then((fields) => {
        if (fields && dialog.open) renderBox();
        return Boolean(fields);
      });
    },
    awardStoryItem(storyKey) {
      const reward = STORY_CLEAR_REWARDS[storyKey];
      const item = reward && SPACE_ITEMS_BY_ID.get(reward.itemId);
      if (!item) return Promise.resolve(false);
      return changeInventory(getSession(), (data) => {
        const claimed = storyRewardClaims(data);
        if (claimed[storyKey]) return { storyRewardsClaimed: claimed };
        return {
          spaceInventory: [...spaceInventory(data), item.id],
          storyRewardsClaimed: { ...claimed, [storyKey]: true },
        };
      }).then((fields) => {
        if (fields && dialog.open) renderBox();
        return Boolean(fields);
      });
    },
    reset() {
      close();
      resetMail();
      pending.clear();
      inventoryWrites = Promise.resolve();
      sending = null;
      claiming = null;
      giftTarget = null;
      mapItems.forEach(({ button }) => { button.hidden = true; });
    },
  };
}

// 交流スペースの画面とリアルタイム購読
export function createSpaceView({
  view,
  openSpace,
  getSession,
  isUserOnline,
  onSpaceProgressChange,
  onProfileChange,
  onFriendshipChange,
}) {
  const culture = createCulturePlaza(view, getSession, getNpcBoardReply);
  const homeScreen = view.closest("#home-screen");
  let latestUsersDocs = [];
  let residentProfileOwnerId = null;
  let mapNeedsInitialFocus = true;
  let board = null;
  let unsubscribeBoard = null;
  let unsubscribeHouseMessages = null;

  function isCurrentSession({ uid, version }) {
    const current = getSession();
    return uid === current.uid && version === current.version && current.user?.uid === uid;
  }

  // ② プロフィール
  const profileAvatarDisplay = document.getElementById("profile-avatar-display");
  const profileNickname = document.getElementById("profile-nickname");
  const profileBio = document.getElementById("profile-bio");
  const profileTags = document.getElementById("profile-tags");
  const toggleProfileEditBtn = document.getElementById("toggle-profile-edit");
  const profileEditForm = document.getElementById("profile-edit-form");
  const profileEditFields = document.getElementById("profile-edit-fields");
  const profileAvatarInput = document.getElementById("profile-avatar-input");
  const profileAvatarPreview = document.getElementById("profile-avatar-preview");
  const profileAvatarPresets = document.getElementById("profile-avatar-presets");
  const profileAvatarModeButtons = profileEditForm.querySelectorAll(
    ".profile-avatar-actions button",
  );
  const profileNicknameInput = document.getElementById("profile-nickname-input");
  const profileBioInput = document.getElementById("profile-bio-input");
  const profileTagsInput = document.getElementById("profile-tags-input");
  const profileSaveBtn = document.getElementById("profile-save");
  const cancelProfileEditBtn = document.getElementById("cancel-profile-edit");
  const profileEditStatus = document.getElementById("profile-edit-status");
  const residentProfileDialog = document.getElementById(
    "resident-profile-dialog",
  );
  const residentProfileAvatar = document.getElementById(
    "resident-profile-avatar",
  );
  const residentProfileName = document.getElementById("resident-profile-name");
  const residentProfileHouse = document.getElementById("resident-profile-house");
  const residentProfileStatus = document.getElementById(
    "resident-profile-status",
  );
  const residentProfileBody = document.getElementById("resident-profile-body");
  const residentProfileIntro = document.getElementById("resident-profile-intro");
  const residentProfileBio = document.getElementById("resident-profile-bio");
  const residentProfileTags = document.getElementById("resident-profile-tags");
  const residentProfileVisit = document.getElementById("resident-profile-visit");
  const houseInterior = document.getElementById("house-interior");
  const houseInteriorArt = document.getElementById("house-interior-art");
  const houseInteriorTitle = document.getElementById("house-interior-title");
  const houseInteriorLight = document.getElementById("house-interior-light");
  const houseInteriorDoor = document.getElementById("house-interior-door");

  // ③ 掲示板
  const boardPostForm = document.getElementById("board-post-form");
  const boardMessageInput = document.getElementById("board-message-input");
  const boardEmotionField = document.getElementById("board-emotion");
  const boardEmotionOptions = boardEmotionField.querySelector(".board-emotion-options");
  const boardEmotionError = document.getElementById("board-emotion-error");
  const boardList = document.getElementById("board-list");
  const toggleBoardMoreBtn = document.getElementById("toggle-board-more");

  function renderProfile(currentUserData) {
    // ① 私の家カード
    spaceHousing.render(currentUserData.spaceHouses);
    spaceItems.render();

    // ② プロフィールカード
    if (profileAvatarDisplay) {
      renderAvatar(profileAvatarDisplay, currentUserData, 52);
    }
    if (profileNickname) {
      profileNickname.textContent = currentUserData.nickname || "ゲスト";
    }
    if (profileBio) {
      profileBio.textContent =
        currentUserData.bio ||
        "地底でのんびり暮らしてます。よろしくお願いします！";
    }

    if (profileTags) {
      const tags = Array.isArray(currentUserData.tags)
        ? currentUserData.tags
        : ["デザイン", "カフェ巡り", "音楽"];
      renderProfileTags(profileTags, tags);
    }
    renderBoardAvatars();
  }

  function renderProfileTags(container, tags) {
    container.replaceChildren();
    tags.forEach((tagText) => {
      const cleanTag = String(tagText).replace(/^#/, "").trim();
      if (!cleanTag) return;
      const span = document.createElement("span");
      span.className = "tag";
      span.textContent = `#${cleanTag}`;
      container.appendChild(span);
    });
  }

  function openResidentProfile(uid, house) {
    const resident = latestUsersDocs.find((user) => user.id === uid);
    if (!resident || residentProfileDialog.open) return;
    residentProfileOwnerId = uid;
    renderAvatar(residentProfileAvatar, resident, 36);
    residentProfileName.textContent = resident.nickname || "地底の住人";
    renderResidentHouse(house);
    renderResidentStatus(isUserOnline(resident, Date.now()));
    const bio = typeof resident.bio === "string" ? resident.bio.trim() : "";
    residentProfileBio.textContent = bio;
    residentProfileIntro.hidden = !bio;
    renderProfileTags(
      residentProfileTags,
      Array.isArray(resident.tags)
        ? resident.tags.filter((tag) => typeof tag === "string")
        : [],
    );
    residentProfileBody.hidden = !bio && !residentProfileTags.childElementCount;
    residentProfileDialog.showModal();
  }

  function renderResidentHouse(house) {
    residentProfileHouse.hidden = !house;
    if (house) {
      residentProfileDialog.dataset.layer = house.layer;
      residentProfileHouse.src = `./images/${house.type}.webp`;
      residentProfileHouse.classList.toggle("is-flipped", house.flipped);
    } else {
      delete residentProfileDialog.dataset.layer;
    }
    const visitWasFocused = residentProfileVisit.contains(document.activeElement);
    residentProfileVisit.hidden = !getHouseInterior(house);
    if (residentProfileVisit.hidden && visitWasFocused) {
      residentProfileDialog.querySelector(".resident-profile-close").focus();
    }
  }

  residentProfileVisit.addEventListener("click", () => {
    const resident = latestUsersDocs.find((user) => user.id === residentProfileOwnerId);
    const [house] = normalizeSpaceHouses(resident?.spaceHouses);
    openHouseInterior(house, `${residentProfileName.textContent}の家`, resident);
  });

  function setHouseLightLit(lit) {
    houseInterior.classList.toggle("is-dark", !lit);
    houseInteriorLight.setAttribute("aria-pressed", String(lit));
    const label = houseInteriorLight.getAttribute("aria-label");
    houseInteriorLight.title = `${label}を${lit ? "消す" : "つける"}`;
  }

  function positionHouseHotspot(button, [left, top, width, height]) {
    Object.assign(button.style, {
      left: `${left + width / 2}%`,
      top: `${top + height / 2}%`,
      width: `${width}%`,
      height: `${height}%`,
    });
  }

  function openHouseInterior(house, title, resident) {
    const interior = getHouseInterior(house);
    if (!interior || houseInterior.open) return;
    if (houseInterior.dataset.interiorType !== house.type) {
      const litImage = new Image();
      litImage.alt = interior.description;
      litImage.src = interior.lit;
      const darkImage = new Image();
      darkImage.alt = "";
      darkImage.className = "house-interior-dark";
      darkImage.src = interior.dark;
      houseInteriorArt.replaceChildren(litImage, darkImage);
      positionHouseHotspot(houseInteriorLight, interior.light);
      positionHouseHotspot(houseInteriorDoor, interior.door);
      houseInterior.dataset.interiorType = house.type;
    }
    houseInteriorTitle.textContent = title;
    houseInteriorLight.setAttribute("aria-label", interior.lightLabel);
    setHouseLightLit(true);
    houseInterior.classList.remove("is-leaving");
    houseInterior.inert = false;
    houseInterior.showModal();
    const session = getSession();
    openRoomEditor({
      session, interior, type: house.type, own: !resident,
      uid: resident ? residentProfileOwnerId : session.uid,
      data: resident || session.data,
    });
  }

  houseInteriorLight.addEventListener("click", () => {
    setHouseLightLit(houseInteriorLight.getAttribute("aria-pressed") !== "true");
  });

  // Keep the modal and its decorations mounted until the exit fade finishes.
  async function leaveHouse(throughDoor = false) {
    if (!houseInterior.open || houseInterior.inert) return;
    houseInterior.inert = true;
    houseInterior.classList.add("is-leaving");
    if (throughDoor) residentProfileDialog.close();
    const fade = houseInterior.getAnimations().find(animation => animation.transitionProperty === "opacity");
    if (fade) await fade.finished.catch(() => {});
    if (houseInterior.open && houseInterior.inert) houseInterior.close();
  }

  houseInteriorDoor.addEventListener("click", () => leaveHouse(true));
  houseInterior.querySelector(".house-interior-header form").addEventListener("submit", event => {
    event.preventDefault();
    leaveHouse();
  });
  houseInterior.addEventListener("cancel", event => {
    if (event.target !== houseInterior || houseInterior.classList.contains("is-editing")) return;
    event.preventDefault();
    leaveHouse();
  });

  houseInterior.addEventListener("close", () => {
    if (houseInterior.open || view.hidden || homeScreen.hidden) return;
    if (residentProfileDialog.open) {
      if (!residentProfileDialog.contains(document.activeElement)) {
        residentProfileDialog.querySelector(".resident-profile-close").focus();
      }
    } else if (!residentProfileOwnerId && (
      document.activeElement === document.body || houseInterior.contains(document.activeElement)
    )) {
      // Presence updates can replace the house button while its interior is open.
      const trigger = spaceMapViewport.querySelector(".own-house");
      (trigger || spaceMapViewport).focus({ preventScroll: true });
    }
  });

  residentProfileDialog.addEventListener("click", (event) => {
    if (event.target !== residentProfileDialog) return;
    const { left, top, right, bottom } =
      residentProfileDialog.getBoundingClientRect();
    if (
      event.clientX < left ||
      event.clientX >= right ||
      event.clientY < top ||
      event.clientY >= bottom
    ) {
      residentProfileDialog.close();
    }
  });

  residentProfileDialog.addEventListener("close", () => {
    if (residentProfileDialog.open) return;
    const uid = residentProfileOwnerId;
    residentProfileOwnerId = null;
    // The users listener can replace the house button while the dialog is open.
    if (!uid || view.hidden || homeScreen.hidden) return;
    const focused = document.activeElement;
    if (focused !== document.body && !residentProfileDialog.contains(focused))
      return;
    const trigger = spaceMapViewport.querySelector(
      `.resident-house[data-owner-id="${CSS.escape(uid)}"] .resident-house-trigger`,
    );
    (trigger || spaceMapViewport).focus({ preventScroll: true });
  });

  function renderResidentStatus(online) {
    const label = online ? "オンライン" : "オフライン";
    if (residentProfileStatus.textContent === label) return;
    residentProfileStatus.classList.toggle("is-online", online);
    residentProfileStatus.textContent = label;
  }

  // ② プロフィール：編集＆Firebase保存
  let avatarSelection = 0;
  let pendingAvatarFields = null;

  function showProfileAvatarPanel(panelId) {
    if (
      panelId === profileAvatarPresets.id &&
      !profileAvatarPresets.childElementCount
    ) {
      buildProfileAvatarPresets();
    }
    profileAvatarModeButtons.forEach((button) => {
      const panel = document.getElementById(button.getAttribute("aria-controls"));
      const expanded = panel.id === panelId;
      panel.hidden = !expanded;
      button.setAttribute("aria-expanded", String(expanded));
    });
  }

  function renderProfileAvatarPreview() {
    const profile = { ...getSession().data, ...pendingAvatarFields };
    renderAvatar(profileAvatarPreview, profile, 52);
    const selected = isAvatarImage(profile.avatarImage)
      ? null
      : avatarPresetKey(profile.avatar);
    profileAvatarPresets.querySelectorAll("button").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.value === selected));
    });
  }

  profileAvatarModeButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") === "true";
      showProfileAvatarPanel(
        expanded ? null : button.getAttribute("aria-controls"),
      );
    });
  });

  function buildProfileAvatarPresets() {
    for (const [avatar, preset] of Object.entries(AVATAR_PRESETS)) {
      const button = document.createElement("button");
      button.type = "button";
      button.value = avatar;
      button.className = "profile-avatar-option";
      button.title = preset.label;
      button.setAttribute("aria-label", preset.label);
      renderAvatar(button, { avatar }, 32);
      button.addEventListener("click", () => {
        avatarSelection += 1;
        pendingAvatarFields = { avatar, avatarImage: null };
        profileAvatarInput.value = "";
        profileSaveBtn.disabled = false;
        profileEditStatus.textContent = "";
        renderProfileAvatarPreview();
      });
      profileAvatarPresets.append(button);
    }
    renderProfileAvatarPreview();
  }

  async function prepareAvatarImage(file) {
    const source = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = source;
      await image.decode();

      const canvas = document.createElement("canvas");
      const size = 192;
      const crop = Math.min(image.naturalWidth, image.naturalHeight);
      canvas.width = size;
      canvas.height = size;
      canvas
        .getContext("2d")
        .drawImage(
          image,
          (image.naturalWidth - crop) / 2,
          (image.naturalHeight - crop) / 2,
          crop,
          crop,
          0,
          0,
          size,
          size,
        );
      const data = canvas.toDataURL("image/webp", 0.82);
      if (isAvatarImage(data)) return data;

      const jpeg = canvas.toDataURL("image/jpeg", 0.85);
      if (isAvatarImage(jpeg)) return jpeg;
      throw new Error("アイコン画像を作成できませんでした。");
    } finally {
      URL.revokeObjectURL(source);
    }
  }

  function openProfileEditForm() {
    const { data: currentUserData } = getSession();
    renderProfileAvatarPreview();
    profileNicknameInput.value = currentUserData.nickname || "";
    profileBioInput.value = currentUserData.bio || "";
    const tagsList = Array.isArray(currentUserData.tags)
      ? currentUserData.tags
      : [];
    profileTagsInput.value = tagsList.join(", ");
    profileEditForm.hidden = false;
    toggleProfileEditBtn.setAttribute("aria-expanded", "true");
  }

  function closeProfileEditForm() {
    avatarSelection += 1;
    pendingAvatarFields = null;
    profileEditForm.hidden = true;
    profileEditForm.reset();
    showProfileAvatarPanel(null);
    profileAvatarPreview.replaceChildren();
    profileEditStatus.textContent = "";
    profileEditFields.disabled = false;
    profileSaveBtn.disabled = false;
    toggleProfileEditBtn.disabled = false;
    toggleProfileEditBtn.setAttribute("aria-expanded", "false");
  }

  toggleProfileEditBtn.addEventListener("click", () => {
    if (profileEditForm.hidden) {
      openProfileEditForm();
    } else {
      closeProfileEditForm();
    }
  });

  cancelProfileEditBtn.addEventListener("click", () => {
    closeProfileEditForm();
    toggleProfileEditBtn.focus();
  });

  profileAvatarInput.addEventListener("change", async () => {
    const selection = ++avatarSelection;
    const file = profileAvatarInput.files[0];
    profileEditStatus.textContent = "";
    profileSaveBtn.disabled = false;
    if (!file) return;

    if (file.type && !AVATAR_FILE_TYPES.includes(file.type)) {
      profileAvatarInput.value = "";
      profileEditStatus.textContent = "JPEG・PNG・WebP の画像を選んでね。";
      return;
    }
    if (file.size > MAX_AVATAR_FILE_SIZE) {
      profileAvatarInput.value = "";
      profileEditStatus.textContent = "10 MB 以下の画像を選んでね。";
      return;
    }

    profileSaveBtn.disabled = true;
    profileEditStatus.textContent = "画像を読み込んでいます…";
    try {
      const avatarImage = await prepareAvatarImage(file);
      if (selection !== avatarSelection) return;
      pendingAvatarFields = { avatarImage };
      renderProfileAvatarPreview();
      profileEditStatus.textContent = "";
    } catch {
      if (selection !== avatarSelection) return;
      profileAvatarInput.value = "";
      profileEditStatus.textContent =
        "画像を読み込めませんでした。別の画像を選んでね。";
    } finally {
      if (selection === avatarSelection) profileSaveBtn.disabled = false;
    }
  });

  profileEditForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (
      profileEditForm.hidden ||
      profileEditFields.disabled ||
      profileSaveBtn.disabled
    )
      return;
    const newNickname = profileNicknameInput.value.trim();
    const newBio = profileBioInput.value.trim();
    const newTags = profileTagsInput.value
      .split(/[,、\s]+/)
      .map((t) => t.replace(/^#/, "").trim())
      .filter(Boolean)
      .slice(0, 3);

    if (!newNickname) return;

    const updatedFields = {
      ...pendingAvatarFields,
      nickname: newNickname,
      bio: newBio || "地底でのんびり暮らしてます。よろしくお願いします！",
      tags: newTags.length > 0 ? newTags : ["地底生活"],
    };

    const session = getSession();
    if (!session.canSave) {
      onProfileChange(updatedFields);
      closeProfileEditForm();
      toggleProfileEditBtn.focus();
      return;
    }

    if (!isCurrentSession(session)) return;
    profileEditFields.disabled = true;
    toggleProfileEditBtn.disabled = true;
    profileEditStatus.textContent = "プロフィールを保存しています…";

    try {
      await setDoc(doc(db, "users", session.uid), updatedFields, { merge: true });
    } catch (error) {
      console.error("プロフィール保存エラー:", error);
      if (isCurrentSession(session)) {
        profileEditFields.disabled = false;
        toggleProfileEditBtn.disabled = false;
        profileEditStatus.textContent =
          "プロフィールを保存できませんでした。もう一度試してね。";
      }
      return;
    }

    if (!isCurrentSession(session)) return;
    onProfileChange(updatedFields);
    closeProfileEditForm();
    toggleProfileEditBtn.focus();
  });

  // 掲示板のリアルタイム購読開始
  function startHouseMessagesListener() {
    if (unsubscribeHouseMessages) return;
    // Keep this separate from the paginated board so every resident is covered.
    const recentPostsQuery = query(
      collection(db, "posts"),
      where("createdAt", ">=", new Date(Date.now() - HOUSE_MESSAGE_LIFETIME_MS)),
      orderBy("createdAt", "desc"),
    );
    unsubscribeHouseMessages = onSnapshot(
      recentPostsQuery,
      (snapshot) => {
        const posts = [];
        snapshot.forEach((docSnap) => {
          posts.push(docSnap.data({ serverTimestamps: "estimate" }));
        });
        spaceHousing.renderMessages(posts);
      },
      (error) => {
        console.warn("家のひとことの取得に失敗:", error);
        spaceHousing.renderMessages([]);
      },
    );
  }

  function startBoardListener() {
    startHouseMessagesListener();
    if (unsubscribeBoard) return;

    const pageSize = 20;
    const posts = query(collection(db, "posts"), orderBy("createdAt", "desc"));
    let recent = [];
    const history = new Map();
    let cursor = null;
    let pinned = false;
    let stopped = false;
    let stopListening;

    function renderPosts() {
      const rows = [...recent, ...history.values()].map((snapshot) => ({
        ...snapshot.data({ serverTimestamps: "estimate" }),
        id: snapshot.id,
      }));
      board.renderPlayers(rows, getSession().uid, cursor?.get("createdAt")?.toMillis());
    }

    function listenToRecent(bound) {
      return onSnapshot(query(posts, bound), { includeMetadataChanges: true }, (snapshot) => {
        if (stopped) return;
        recent = snapshot.docs;
        if (!pinned) {
          cursor = !snapshot.metadata.fromCache && recent.length === pageSize
            ? recent.at(-1) : null;
        }
        renderPosts();
      }, (error) => {
        console.error("掲示板の取得エラー:", error);
        if (!stopped) board.showLoadError();
      });
    }

    async function loadOlder() {
      if (!cursor || stopped) return;
      // 最初のページの境界を固定し、新着で20件目が履歴との間に抜け落ちるのを防ぐ。
      if (!pinned) {
        pinned = true;
        stopListening();
        stopListening = listenToRecent(endAt(cursor));
      }
      const page = await getDocsFromServer(query(posts, startAfter(cursor), limit(pageSize)));
      if (stopped) return;
      for (const snapshot of page.docs) history.set(snapshot.id, snapshot);
      cursor = page.size === pageSize ? page.docs.at(-1) : null;
      renderPosts();
    }

    async function deletePost(id) {
      await deleteDoc(doc(db, "posts", id));
      if (!stopped && history.delete(id)) renderPosts();
    }

    board = createSpaceBoard(boardList, deletePost, renderBoardAvatars, loadOlder);
    stopListening = listenToRecent(limit(pageSize));
    unsubscribeBoard = () => {
      stopped = true;
      stopListening();
      board.dispose();
      board = null;
    };
  }

  function renderBoardAvatars() {
    const { uid: ownerId, data } = getSession();
    const residents = new Map(latestUsersDocs.map((user) => [user.id, user]));
    boardList.querySelectorAll(".board-avatar[data-uid]").forEach((container) => {
      const uid = container.dataset.uid;
      const profile =
        uid === ownerId ? data : residents.get(uid);
      renderAvatar(
        container,
        {
          avatar: profile?.avatar ?? container.dataset.avatar,
          avatarImage: profile?.avatarImage,
        },
        30,
      );
    });
  }

  // ③ 掲示板：新規投稿＆もっと見る切り替え
  SPACE_EMOTIONS.forEach((emotion) => {
    const label = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "emotion";
    radio.value = emotion.id;
    radio.setAttribute("aria-label", emotion.label);
    const icon = renderSpaceEmotion(emotion);
    icon.setAttribute("aria-hidden", "true");
    label.append(radio, icon);
    boardEmotionOptions.append(label);
  });

  boardEmotionField.addEventListener("change", () => {
    boardEmotionError.textContent = "";
  });

  boardPostForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = boardMessageInput.value.trim();
    const submitBtn = boardPostForm.querySelector('button[type="submit"]');
    if (!text || submitBtn.disabled) return;
    const emotion = getSpaceEmotion(new FormData(boardPostForm).get("emotion"));
    if (!emotion) {
      boardEmotionError.textContent = "今の気持ちをひとつ選んでね。";
      boardEmotionField.querySelector("input").focus();
      return;
    }

    const { uid, version, data } = getSession();
    submitBtn.disabled = true;
    boardMessageInput.disabled = true;
    boardEmotionField.disabled = true;

    try {
      const npcReplyId = chooseNpcBoardReply(emotion.id);
      await addDoc(collection(db, "posts"), {
        uid: uid || "guest",
        nickname: data.nickname || "ゲスト",
        avatar: avatarPresetKey(data.avatar),
        text: text,
        emotion: emotion.id,
        ...(npcReplyId ? { npcReplyId, npcReplyUnread: true } : {}),
        createdAt: serverTimestamp(),
      });
      if (version === getSession().version) {
        boardPostForm.reset();
        boardList.scrollTop = 0;
        boardList.scrollIntoView({ block: "nearest" });
      }
    } catch (error) {
      console.error("掲示板投稿エラー:", error);
      if (version === getSession().version) alert("投稿に失敗しました。もう一度試してね。");
    } finally {
      submitBtn.disabled = false;
      boardMessageInput.disabled = false;
      boardEmotionField.disabled = false;
    }
  });

  toggleBoardMoreBtn.addEventListener("click", () => {
    const isExpanded = boardList.classList.toggle("expanded");
    toggleBoardMoreBtn.setAttribute("aria-expanded", String(isExpanded));
    toggleBoardMoreBtn.querySelector(".board-more-label").textContent =
      isExpanded ? "閉じる" : "もっと見る";
  });

  // =========================================
  // ④ 交流スペース：地層マップの移動と拡大・縮小
  // =========================================
  const spaceMapViewport = document.getElementById("space-map-viewport");
  const spaceMapCanvas = document.getElementById("space-map-canvas");
  const spaceMapSize = spaceMapCanvas.parentElement;
  const spaceMapZoomReset = document.getElementById("space-map-zoom-reset");
  const spaceMapZoomValue = document.getElementById("space-map-zoom-value");
  const spaceMinimapSurface = document.getElementById("space-minimap-surface");
  const spaceMinimapWindow = document.getElementById("space-minimap-window");
  const spaceMinimapDepthValue = document.getElementById("space-minimap-depth-value");
  const defaultMapZoom = 1;
  let mapZoom = defaultMapZoom;
  let mapGesture = null;

  function focusMapOnHome() {
    const house = spaceMapViewport.querySelector(".own-house");
    if (!house) {
      spaceMapViewport.scrollTo({
        left: (spaceMapViewport.scrollWidth - spaceMapViewport.clientWidth) / 2,
        top: 0,
      });
      return;
    }
    const viewportRect = spaceMapViewport.getBoundingClientRect();
    const houseRect = house.getBoundingClientRect();
    spaceMapViewport.scrollTo({
      left:
        spaceMapViewport.scrollLeft +
        houseRect.left -
        viewportRect.left +
        houseRect.width / 2 -
        spaceMapViewport.clientWidth * 0.42,
      top:
        spaceMapViewport.scrollTop +
        houseRect.top -
        viewportRect.top +
        houseRect.height / 2 -
        spaceMapViewport.clientHeight * 0.55,
      behavior: "auto",
    });
  }

  function centerMapOnElement(element) {
    const viewportRect = spaceMapViewport.getBoundingClientRect();
    const elementRect = element.getBoundingClientRect();
    let visibleRight = viewportRect.right;
    if (!spaceRightPanel.hidden) {
      const panelLeft = spaceRightPanel.getBoundingClientRect().left;
      const maxScrollLeft = spaceMapViewport.scrollWidth - spaceMapViewport.clientWidth;
      const remainingScroll = maxScrollLeft - spaceMapViewport.scrollLeft;
      if (panelLeft - viewportRect.left < elementRect.width + 32 ||
        elementRect.right - remainingScroll > panelLeft) {
        setSpacePanelCollapsed(true);
      } else {
        visibleRight = panelLeft;
      }
    }
    spaceMapViewport.scrollBy({
      left: elementRect.left + elementRect.width / 2 - (viewportRect.left + visibleRight) / 2,
      top: elementRect.top + elementRect.height / 2 - (viewportRect.top + viewportRect.bottom) / 2,
      behavior: "auto",
    });
  }

  function focusMapOnNpc({ marker, trigger }) {
    centerMapOnElement(marker);
    const rect = trigger.getBoundingClientRect();
    const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    // 地層の端で操作パネルに重なる場合も、地底人をクリックできる位置まで寄る。
    if (!trigger.contains(center) && mapZoom < 2) {
      setMapZoom(2);
      centerMapOnElement(marker);
    }
    trigger.focus({ preventScroll: true });
  }

  function updateMapScrollbar() {
    const mapWidth = spaceMapSize.offsetWidth;
    const mapHeight = spaceMapSize.offsetHeight;
    if (!mapWidth || !mapHeight) return;
    const viewportWidth = spaceMapViewport.clientWidth;
    const viewportHeight = spaceMapViewport.clientHeight;
    const scrollTop = spaceMapViewport.scrollTop;
    const maxScrollTop = Math.max(1, mapHeight - viewportHeight);
    const depth = String(Math.round(clamp(scrollTop / maxScrollTop) * 300));
    if (spaceMinimapDepthValue.textContent !== depth) spaceMinimapDepthValue.textContent = depth;
    spaceMinimapWindow.style.width = `${clamp(viewportWidth / mapWidth) * 100}%`;
    spaceMinimapWindow.style.height = `${clamp(viewportHeight / mapHeight) * 100}%`;
    spaceMinimapWindow.style.left = `${(spaceMapViewport.scrollLeft / mapWidth) * 100}%`;
    spaceMinimapWindow.style.top = `${(scrollTop / mapHeight) * 100}%`;
  }

  function setMapZoom(zoom) {
    mapZoom = zoom;
    view.style.setProperty("--space-map-zoom", zoom);
    const atDefaultZoom = zoom === defaultMapZoom;
    if (atDefaultZoom && document.activeElement === spaceMapZoomReset) {
      spaceMapViewport.focus({ preventScroll: true });
    }
    spaceMapZoomReset.hidden = atDefaultZoom;
    const percentage = `${Math.round(zoom * 100)}%`;
    if (spaceMapZoomValue.textContent !== percentage) {
      spaceMapZoomValue.textContent = percentage;
    }
  }

  function zoomMapAt(zoom, clientX, clientY) {
    const nextZoom = Math.min(2.5, Math.max(defaultMapZoom, zoom));
    if (nextZoom === mapZoom) return;

    // Keep the same point on the map under the cursor as its scroll area resizes.
    const before = spaceMapCanvas.getBoundingClientRect();
    if (!before.width || !before.height) return;
    const x = clamp((clientX - before.left) / before.width);
    const y = clamp((clientY - before.top) / before.height);
    setMapZoom(nextZoom);
    const after = spaceMapCanvas.getBoundingClientRect();
    spaceMapViewport.scrollBy({
      left: after.left + x * after.width - clientX,
      top: after.top + y * after.height - clientY,
    });
    updateMapScrollbar();
  }

  spaceMapZoomReset.addEventListener("click", () => {
    const rect = spaceMapViewport.getBoundingClientRect();
    zoomMapAt(defaultMapZoom, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  spaceMinimapSurface.addEventListener("click", (event) => {
    const rect = spaceMinimapSurface.getBoundingClientRect();
    spaceMapViewport.scrollTo({
      left:
        ((event.clientX - rect.left) / rect.width) *
        spaceMapSize.offsetWidth -
        spaceMapViewport.clientWidth / 2,
      top:
        ((event.clientY - rect.top) / rect.height) *
        spaceMapSize.offsetHeight -
        spaceMapViewport.clientHeight / 2,
      behavior: "auto",
    });
  });
  spaceMinimapSurface.addEventListener("keydown", (event) => {
    const directions = {
      ArrowLeft: [-200, 0],
      ArrowRight: [200, 0],
      ArrowUp: [0, -200],
      ArrowDown: [0, 200],
    };
    const direction = directions[event.key];
    if (direction) {
      event.preventDefault();
      spaceMapViewport.scrollBy({ left: direction[0], top: direction[1] });
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      focusMapOnHome();
    }
  });

  function syncSpacePreviewZoom() {
    if (view.hidden || homeScreen.hidden) return;
    const width = homeScreen.offsetWidth;
    const zoom = homeScreen.currentCSSZoom || homeScreen.getBoundingClientRect().width / width;
    if (zoom > 0 && zoom < 0.99) {
      homeScreen.style.setProperty("--space-preview-zoom", String(zoom));
    } else {
      homeScreen.style.removeProperty("--space-preview-zoom");
    }
  }

  if (spaceMapViewport) {
    new ResizeObserver(syncSpacePreviewZoom).observe(homeScreen);
    // スクロール時に全体マップの表示範囲を同期
    spaceMapViewport.addEventListener("scroll", updateMapScrollbar, {
      passive: true,
    });
    window.addEventListener("resize", updateMapScrollbar);
    new ResizeObserver(updateMapScrollbar).observe(spaceMapViewport);

    // Chromium and Firefox report trackpad pinches as wheel events with Ctrl set.
    spaceMapViewport.addEventListener("wheel", (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (mapGesture) return;
      const mode = event.deltaMode;
      let unit = 1;
      if (mode === WheelEvent.DOM_DELTA_LINE) unit = 16;
      if (mode === WheelEvent.DOM_DELTA_PAGE) unit = spaceMapViewport.clientHeight;
      const factor = Math.exp(-event.deltaY * unit * 0.01);
      zoomMapAt(mapZoom * factor, event.clientX, event.clientY);
    }, { passive: false });

    // Safari reports the scale relative to the start of the pinch.
    spaceMapViewport.addEventListener("gesturestart", (event) => {
      event.preventDefault();
      mapGesture = { x: event.clientX, y: event.clientY, scale: 1 };
    }, { passive: false });
    spaceMapViewport.addEventListener("gesturechange", (event) => {
      if (!mapGesture) return;
      event.preventDefault();
      if (!Number.isFinite(event.scale) || event.scale <= 0) return;
      zoomMapAt(mapZoom * event.scale / mapGesture.scale, mapGesture.x, mapGesture.y);
      mapGesture.scale = event.scale;
    }, { passive: false });
    spaceMapViewport.addEventListener("gestureend", () => {
      mapGesture = null;
    });

    // Capture only after a drag threshold, so a click can place a house or open a profile.
    let drag = null;
    let suppressMapClick = false;

    spaceMapViewport.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      suppressMapClick = false;
      if (
        event.target.closest(
          "button:not(.resident-house-trigger), a, input, select, textarea, .house-speech",
        )
      )
        return;
      // Native touch scrolling supports both axes and cancels taps after a swipe.
      if (event.pointerType === "touch") return;
      drag = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        left: spaceMapViewport.scrollLeft,
        top: spaceMapViewport.scrollTop,
        moved: false,
      };
    });

    spaceMapViewport.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      if (!drag.moved) {
        drag.moved = true;
        spaceMapViewport.classList.add("is-dragging");
        spaceMapViewport.setPointerCapture(event.pointerId);
      }
      event.preventDefault();
      spaceMapViewport.scrollLeft = drag.left - dx;
      spaceMapViewport.scrollTop = drag.top - dy;
    });

    const stopMapDragging = (event) => {
      if (
        !drag ||
        (event?.pointerId !== undefined && event.pointerId !== drag.id)
      )
        return;
      suppressMapClick = drag.moved;
      const pointerId = drag.id;
      drag = null;
      spaceMapViewport.classList.remove("is-dragging");
      if (spaceMapViewport.hasPointerCapture(pointerId))
        spaceMapViewport.releasePointerCapture(pointerId);
    };

    window.addEventListener("pointerup", stopMapDragging);
    window.addEventListener("pointercancel", stopMapDragging);
    window.addEventListener("blur", () => {
      mapGesture = null;
      stopMapDragging();
    });
    spaceMapViewport.addEventListener("lostpointercapture", stopMapDragging);
    spaceMapViewport.addEventListener(
      "click",
      (event) => {
        if (!suppressMapClick || event.detail === 0) return;
        suppressMapClick = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
  }

  const phrasebook = initPhrasebook(getSession);
  const spaceNpcs = createSpaceNpcs(
    spaceMapViewport,
    document.getElementById("space-npc-dialog"),
    onFriendshipChange,
    (recipient) => spaceItems.openGift(recipient),
    culture.recordAnswer,
  );
  const spaceItems = createSpaceItems(
    view, spaceMapViewport, getSession, isCurrentSession, onSpaceProgressChange,
    (id) => latestUsersDocs.find((user) => user.id === id),
    (post) => {
      if (view.hidden) openSpace();
      startBoardListener();
      setSpacePanelCollapsed(false);
      if (!boardList.classList.contains("expanded")) toggleBoardMoreBtn.click();
      board.focusReply(post);
    },
  );
  document.getElementById("resident-profile-gift").addEventListener("click", () => {
    const resident = latestUsersDocs.find((user) => user.id === residentProfileOwnerId);
    if (resident) {
      spaceItems.openGift({ id: resident.id, name: resident.nickname || "地底の住人", kind: "player" });
    }
  });

  const openRoomEditor = createRoomEditor({
    dialog: houseInterior,
    items: ROOM_ITEMS_BY_ID,
    openItemBox: spaceItems.openForRoom,
    async loadPhotos(room) {
      const snapshot = await getDoc(doc(db, "roomPhotos", room.uid));
      const data = snapshot.data();
      if (!data || data.version !== room.data.roomPhotoVersion ||
          !Array.isArray(data.photos) || !data.photos.every(validRoomPhoto)) throw new Error("photos");
      return data.photos;
    },
    save(room, layout, photos) {
      return spaceItems.changeInventory(room.session, (profile, transaction) => {
        const [house] = normalizeSpaceHouses(profile.spaceHouses);
        const before = roomEntries(profile, ROOM_ITEMS_BY_ID);
        const available = remainingRoomInventory(profile, before, layout);
        if (!available || availableBadges(profile, layout) < 0 ||
            house?.type !== room.type || profile.roomRevision !== room.data.roomRevision) {
          throw new Error("conflict");
        }
        const revision = newSpaceId();
        const update = { spaceInventory: available, roomDecor: layout, roomRevision: revision };
        // null leaves the photo document and its version intact. [] removes the last photo.
        if (photos === null) return update;
        if (photos.length) {
          transaction.set(doc(db, "roomPhotos", room.uid), { photos, version: revision });
        } else if (profile.roomPhotoVersion) {
          transaction.delete(doc(db, "roomPhotos", room.uid));
        }
        return { ...update, roomPhotoVersion: photos.length ? revision : null };
      });
    },
  });

  const spaceHousing = createSpaceHousing({
    canSave: () => getSession().canSave,
    ownerName: () => getSession().data.nickname || "私",
    ownerId: () => getSession().uid,
    onPlacementStart: () => setSpacePanelCollapsed(true),
    onOwnHouseSelect: (house) => openHouseInterior(house, "私の家"),
    onResidentSelect: openResidentProfile,
    onGift: spaceItems.openGift,
    onLayoutChange() {
      spaceNpcs.updateLayout();
      spaceItems.updateLayout();
    },
    onChange(houses, previousWrite) {
      const session = getSession();
      const fields = {
        spaceHouses: houses,
        houseLocation: houseLocation(houses[0]),
      };
      onSpaceProgressChange(fields);
      // Return items on a house change. Photos remain and are fitted to the new hotspots on entry.
      const previousType = session.data.spaceHouses?.[0]?.type;
      return previousWrite.then(() => {
        if (!isCurrentSession(session)) return;
        return spaceItems.changeInventory(session, (profile, transaction) => {
          if (transaction) transaction.set(doc(db, "users", session.uid), fields, { merge: true });
          const oldType = transaction ? profile.spaceHouses?.[0]?.type : previousType;
          const before = roomEntries(profile, ROOM_ITEMS_BY_ID);
          if (oldType === houses[0]?.type || !before.some(piece => piece.id)) return null;
          return {
            spaceInventory: remainingRoomInventory(profile, before, []),
            roomDecor: before.filter(piece => !piece.id),
            roomRevision: newSpaceId(),
          };
        });
      });
    },
  });

  const toggleSpacePanel = document.getElementById("toggle-space-panel");
  const spaceRightPanel = document.getElementById("space-right-panel");
  const minimap = spaceMinimapSurface.closest(".space-minimap");
  const toolbar = view.querySelector(".house-toolbar");
  const cancelHouse = document.getElementById("house-cancel");

  function layoutHouseControls() {
    if (view.hidden || homeScreen.hidden) return;
    const gap = spaceRightPanel.offsetLeft - minimap.offsetLeft - minimap.offsetWidth;
    const below = !spaceRightPanel.hidden && gap < 220;
    view.classList.toggle("has-controls-below-panel", below);
    if (!below) return;
    const buttonsHeight = toolbar.offsetHeight + (cancelHouse.hidden ? 0 : cancelHouse.offsetHeight + 6);
    const height = gap < 10 ? Math.max(buttonsHeight, minimap.offsetHeight + 5) : buttonsHeight;
    view.style.setProperty("--space-controls-height", height + "px");
  }

  const controlsObserver = new ResizeObserver(layoutHouseControls);
  [spaceMapViewport, spaceRightPanel, minimap, toolbar, cancelHouse].forEach((element) => controlsObserver.observe(element));

  const SPACE_PANEL_PREF_KEY = "deepys-space-panel-collapsed";

  document.getElementById("space-go-home").addEventListener("click", () => {
    const house = spaceMapViewport.querySelector(".own-house");
    if (!house) return;
    centerMapOnElement(house);
    house.focus({ preventScroll: true });
  });

  function setSpacePanelCollapsed(collapsed) {
    if (collapsed && spaceRightPanel.contains(document.activeElement))
      toggleSpacePanel.focus();
    view.classList.toggle("is-panel-collapsed", collapsed);
    spaceRightPanel.hidden = collapsed;
    layoutHouseControls();
    toggleSpacePanel.setAttribute("aria-expanded", String(!collapsed));
    const label = collapsed ? "右パネルを開く" : "右パネルを閉じる";
    toggleSpacePanel.setAttribute("aria-label", label);
    toggleSpacePanel.title = label;
    requestAnimationFrame(updateMapScrollbar);
  }

  let savedPanelCollapsed = window.matchMedia("(max-width: 950px)").matches;
  try {
    const preference = localStorage.getItem(SPACE_PANEL_PREF_KEY);
    if (preference !== null) savedPanelCollapsed = preference === "1";
  } catch {
    /* Use the default layout. */
  }
  setSpacePanelCollapsed(savedPanelCollapsed);
  toggleSpacePanel.addEventListener("click", () => {
    const collapsed = !spaceRightPanel.hidden;
    setSpacePanelCollapsed(collapsed);
    try {
      localStorage.setItem(SPACE_PANEL_PREF_KEY, collapsed ? "1" : "0");
    } catch {
      /* The panel still works without storage. */
    }
  });

  function renderResidents(users) {
    latestUsersDocs = users;
    culture.setHouseCount(users.filter((user) => normalizeSpaceHouses(user.spaceHouses).length).length);
    if (residentProfileDialog.open) {
      const resident = users.find((user) => user.id === residentProfileOwnerId);
      if (resident) renderAvatar(residentProfileAvatar, resident, 36);
      const [house] = normalizeSpaceHouses(resident?.spaceHouses);
      renderResidentHouse(house);
    }
    renderBoardAvatars();
    spaceItems.refreshMailAvatars();
    spaceHousing.renderResidents(users, getSession().uid);
  }

  return {
    renderProfile,
    renderResidents,
    awardRandomItem: spaceItems.awardRandomItem,
    rollRandomItem: spaceItems.rollRandomItem,
    saveItems: spaceItems.saveItems,
    renderItems: spaceItems.render,
    awardStoryItem: spaceItems.awardStoryItem,
    closeProfileEdit: closeProfileEditForm,
    startBoard: startBoardListener,
    startMail: spaceItems.startMail,
    prepareEntry(users) {
      mapNeedsInitialFocus = true;
      renderResidents(users);
    },
    updateResidentPresence(now) {
      if (!residentProfileDialog.open) return;
      const resident = latestUsersDocs.find((user) => user.id === residentProfileOwnerId);
      renderResidentStatus(isUserOnline(resident, now));
    },
    enter(visitCharacterId) {
      culture.start();
      syncSpacePreviewZoom();
      const target = spaceNpcs.enter(visitCharacterId);
      spaceItems.startMail({ checkDelivery: true });
      spaceItems.render();
      requestAnimationFrame(() => {
        if (view.hidden || homeScreen.hidden) return;
        if (target?.marker.isConnected && !target.marker.hidden) {
          focusMapOnNpc(target);
          mapNeedsInitialFocus = false;
        } else if (mapNeedsInitialFocus) {
          focusMapOnHome();
          mapNeedsInitialFocus = false;
        }
        updateMapScrollbar();
      });
    },
    leave() {
      board?.clearMailTarget();
      mapGesture = null;
      spaceNpcs.leave();
      phrasebook.close();
      spaceItems.close();
      houseInterior.close();
      culture.stop();
      residentProfileDialog.close();
      spaceHousing.cancel();
    },
    reset() {
      mapGesture = null;
      setMapZoom(defaultMapZoom);
      unsubscribeBoard?.();
      unsubscribeBoard = null;
      unsubscribeHouseMessages?.();
      unsubscribeHouseMessages = null;
      closeProfileEditForm();
      houseInterior.close();
      culture.stop();
      residentProfileDialog.close();
      spaceNpcs.leave();
      phrasebook.close();
      spaceItems.reset();
      boardPostForm.reset();
      boardEmotionError.textContent = "";
      spaceHousing.reset();
      latestUsersDocs = [];
    },
  };
}
