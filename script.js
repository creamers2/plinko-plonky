/*
  PLINKO PLONKY — GAME HUB
  Add games in the GAMES array below. A matching image and HTML file use the
  game's name, for example:
    images/My Cool Game.png
    games/My Cool Game/My Cool Game.html

  Credits and unlocked games are saved in this browser with localStorage.
*/

const GAMES = [
  {
    name: "Welcome Demo",
    description: "A tiny sample game so you can test the launcher.",
    price: 0,
    image: "images/Welcome Demo.png",
    html: "games/Welcome Demo/Welcome Demo.html"
  },
  // Add more games like this:
  // {
  //   name: "My Racing Game",
  //   description: "Race around your own little world.",
  //   price: 45,
  //   image: "images/My Racing Game.png",
  //   html: "games/My Racing Game/My Racing Game.html"
  // },
];

const STORAGE_KEY = "pixelArcadePlonky_v2";
const LEGACY_STORAGE_KEY = "pixelArcadePlonky_v1";
const AUTH_STORAGE_KEY = "pixelArcadeLocalAccounts_v1";
const SESSION_STORAGE_KEY = "pixelArcadeLocalSession_v1";
const MIGRATION_STORAGE_KEY = "pixelArcadeAccountSaveMigrated_v1";
const STARTER_CREDITS = 25;
const DAILY_BONUS = 10;
const BALL_COST = 5;
const REWARDS = [0, 2, 4, 7, 12, 7, 4, 2, 0];

let currentUser = null;
let state = createDefaultState();

const headerCredits = document.getElementById("header-credits");
const shopGrid = document.getElementById("shop-grid");
const libraryGrid = document.getElementById("library-grid");
const libraryCount = document.getElementById("library-count");
const plinkoStatus = document.getElementById("plinko-status");
const dropOneButton = document.getElementById("drop-one");
const dropThreeButton = document.getElementById("drop-three");
const dailyBonusButton = document.getElementById("daily-bonus");
const aimSlider = document.getElementById("aim-slider");
const aimReadout = document.getElementById("aim-readout");
const canvas = document.getElementById("plinko-canvas");
const ctx = canvas.getContext("2d");

function createDefaultState() {
  return {
    credits: STARTER_CREDITS,
    owned: [],
    lastBonusDate: "",
    starterGranted: true
  };
}

function normalizeGameState(saved) {
  const hasSavedState = saved && typeof saved === "object";
  return {
    credits: hasSavedState && Number.isFinite(saved.credits)
      ? Math.max(0, Math.floor(saved.credits)) : 0,
    owned: hasSavedState && Array.isArray(saved.owned)
      ? saved.owned.filter(value => typeof value === "string") : [],
    lastBonusDate: hasSavedState && typeof saved.lastBonusDate === "string"
      ? saved.lastBonusDate : "",
    starterGranted: Boolean(hasSavedState && saved.starterGranted)
  };
}

function accountGameStorageKey(userKey) {
  return `pixelArcadePlonky_account_${encodeURIComponent(userKey)}`;
}

function readAuthDatabase() {
  try {
    const parsed = JSON.parse(localStorage.getItem(AUTH_STORAGE_KEY) || "{}");
    return parsed && parsed.users && typeof parsed.users === "object"
      ? parsed : { users: {} };
  } catch (error) {
    console.warn("Could not read local accounts.", error);
    return { users: {} };
  }
}

function writeAuthDatabase(database) {
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(database));
}

function readOldGameSave() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (error) {
    return null;
  }
}

function loadStateForUser(userKey) {
  const storageKey = accountGameStorageKey(userKey);
  let saved = null;

  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) saved = JSON.parse(raw);
  } catch (error) {
    console.warn("Could not read this account's saved game progress.", error);
  }

  if (!saved) {
    const database = readAuthDatabase();
    const accountCount = Object.keys(database.users).length;
    const migrationDone = localStorage.getItem(MIGRATION_STORAGE_KEY) === "1";
    const oldSave = !migrationDone && accountCount === 1 ? readOldGameSave() : null;

    // Keep the previous browser profile's credits and unlocks for the first
    // account created after this update. Other accounts start independently.
    saved = oldSave || createDefaultState();
    if (oldSave) localStorage.setItem(MIGRATION_STORAGE_KEY, "1");
  }

  const loaded = normalizeGameState(saved);
  if (!loaded.starterGranted) {
    loaded.credits += STARTER_CREDITS;
    loaded.starterGranted = true;
  }

  try {
    localStorage.setItem(storageKey, JSON.stringify(loaded));
  } catch (error) {
    console.warn("Could not save the account's initial game progress.", error);
  }
  return loaded;
}

function saveState() {
  if (!currentUser) return;

  try {
    localStorage.setItem(accountGameStorageKey(currentUser.key), JSON.stringify(state));
  } catch (error) {
    console.warn("Could not save GameHub progress in this browser.", error);
    plinkoStatus.textContent = "Your browser blocked saving. Check its site storage settings.";
  }
  updateWallet();
}

function setAuthMessage(message, isError = false) {
  const element = document.getElementById("auth-message");
  element.textContent = message;
  element.classList.toggle("error", isError);
}

function showAuthMode(mode) {
  const signingUp = mode === "signup";
  document.getElementById("signin-form").hidden = signingUp;
  document.getElementById("signup-form").hidden = !signingUp;
  document.getElementById("auth-tab-signin").classList.toggle("active", !signingUp);
  document.getElementById("auth-tab-signup").classList.toggle("active", signingUp);
  document.getElementById("auth-tab-signin").setAttribute("aria-selected", String(!signingUp));
  document.getElementById("auth-tab-signup").setAttribute("aria-selected", String(signingUp));
  document.getElementById("auth-title").innerHTML = signingUp
    ? 'MAKE AN ACCOUNT.<br><span>JOIN THE ARCADE!</span>'
    : 'WELCOME,<br><span>PLONKY PLAYER!</span>';
  setAuthMessage(signingUp ? "Create your player account to get started." : "Please sign in to continue.");
}

function activateAccount(userKey, account) {
  currentUser = { key: userKey, username: account.username };
  state = loadStateForUser(userKey);
  document.body.classList.remove("auth-locked");
  document.getElementById("auth-screen").hidden = true;
  document.getElementById("active-username").textContent = account.username.toUpperCase();
  updateWallet();
  renderGames();
  updateDropButtons();
  plinkoStatus.textContent = `Welcome back, ${account.username}! Choose a drop position to play.`;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function hashPassword(password, saltBase64) {
  if (!window.crypto || !crypto.subtle) {
    throw new Error("Secure password hashing is unavailable. Open this site over HTTPS or localhost.");
  }
  const salt = saltBase64 ? base64ToBytes(saltBase64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const derived = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt,
    iterations: 150000,
    hash: "SHA-256"
  }, key, 256);
  return {
    salt: saltBase64 || bytesToBase64(salt),
    hash: Array.from(new Uint8Array(derived), byte => byte.toString(16).padStart(2, "0")).join("")
  };
}

function sameHash(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function handleSignUp(event) {
  event.preventDefault();
  const username = document.getElementById("signup-username").value.trim();
  const password = document.getElementById("signup-password").value;
  const confirm = document.getElementById("signup-confirm").value;
  const userKey = username.toLowerCase();

  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    setAuthMessage("Usernames must be 3–20 characters using letters, numbers or underscores.", true);
    return;
  }
  if (password.length < 8) {
    setAuthMessage("Please choose a password with at least 8 characters.", true);
    return;
  }
  if (password !== confirm) {
    setAuthMessage("Those passwords do not match. Try again.", true);
    return;
  }

  const submit = document.querySelector("#signup-form .auth-submit");
  submit.disabled = true;
  submit.textContent = "MAKING ACCOUNT...";
  try {
    const database = readAuthDatabase();
    if (database.users[userKey]) {
      setAuthMessage("That username is already taken. Try another one.", true);
      return;
    }

    const credentials = await hashPassword(password);
    database.users[userKey] = {
      username,
      salt: credentials.salt,
      passwordHash: credentials.hash,
      createdAt: new Date().toISOString()
    };
    writeAuthDatabase(database);
    localStorage.setItem(SESSION_STORAGE_KEY, userKey);
    document.getElementById("signup-form").reset();
    activateAccount(userKey, database.users[userKey]);
  } catch (error) {
    setAuthMessage(error.message || "Could not create your account in this browser.", true);
  } finally {
    submit.disabled = false;
    submit.textContent = "CREATE ACCOUNT →";
  }
}

async function handleSignIn(event) {
  event.preventDefault();
  const userKey = document.getElementById("signin-username").value.trim().toLowerCase();
  const password = document.getElementById("signin-password").value;
  const submit = document.querySelector("#signin-form .auth-submit");
  submit.disabled = true;
  submit.textContent = "CHECKING...";

  try {
    const database = readAuthDatabase();
    const account = database.users[userKey];
    if (!account) {
      setAuthMessage("Username or password is incorrect.", true);
      return;
    }

    const credentials = await hashPassword(password, account.salt);
    if (!sameHash(credentials.hash, account.passwordHash)) {
      setAuthMessage("Username or password is incorrect.", true);
      return;
    }

    localStorage.setItem(SESSION_STORAGE_KEY, userKey);
    document.getElementById("signin-form").reset();
    activateAccount(userKey, account);
  } catch (error) {
    setAuthMessage(error.message || "Could not sign in. Please try again.", true);
  } finally {
    submit.disabled = false;
    submit.textContent = "ENTER THE ARCADE →";
  }
}

function restoreLocalSession() {
  const sessionKey = localStorage.getItem(SESSION_STORAGE_KEY);
  const database = readAuthDatabase();
  const account = sessionKey && database.users[sessionKey];
  if (account) {
    activateAccount(sessionKey, account);
  } else {
    localStorage.removeItem(SESSION_STORAGE_KEY);
    document.body.classList.add("auth-locked");
    document.getElementById("auth-screen").hidden = false;
  }
}

function signOut() {
  localStorage.removeItem(SESSION_STORAGE_KEY);
  currentUser = null;
  state = createDefaultState();
  balls = [];
  document.body.classList.add("auth-locked");
  document.getElementById("auth-screen").hidden = false;
  document.getElementById("signin-form").reset();
  document.getElementById("signup-form").reset();
  showAuthMode("signin");
  document.getElementById("signin-username").focus();
}

function updateWallet() {
  headerCredits.textContent = state.credits.toLocaleString();
}

function isOwned(game) {
  return game.price === 0 || state.owned.includes(game.name);
}

function makeGameCard(game, mode) {
  const card = document.createElement("article");
  card.className = "game-card";

  const picture = document.createElement("div");
  picture.className = "game-card-image";
  const img = document.createElement("img");
  img.alt = `${game.name} cover`;
  img.loading = "lazy";
  img.src = game.image;
  img.onerror = () => {
    img.remove();
    picture.textContent = "★ " + game.name.toUpperCase() + " ★";
  };
  picture.appendChild(img);

  const content = document.createElement("div");
  content.className = "game-card-content";
  const title = document.createElement("h3");
  title.textContent = game.name;
  const description = document.createElement("p");
  description.textContent = game.description || "A game from your collection.";
  content.append(title, description);

  if (mode === "shop") {
    const price = document.createElement("div");
    price.className = "game-price";
    const priceText = document.createElement("span");
    priceText.textContent = game.price === 0 ? "FREE" : `◆ ${game.price} CREDITS`;
    price.appendChild(priceText);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "pixel-button orange";
    if (isOwned(game)) {
      price.appendChild(Object.assign(document.createElement("span"), { className: "owned-label", textContent: "UNLOCKED" }));
      button.textContent = "▶ PLAY GAME";
      button.addEventListener("click", () => launchGame(game));
    } else {
      button.textContent = state.credits >= game.price ? "UNLOCK GAME" : "NEED MORE CREDITS";
      button.disabled = state.credits < game.price;
      button.addEventListener("click", () => buyGame(game));
    }
    content.append(price, button);
  } else {
    const status = document.createElement("div");
    status.className = "game-price";
    status.innerHTML = '<span class="owned-label">★ UNLOCKED</span>';
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pixel-button mint";
    button.textContent = "▶ PLAY GAME";
    button.addEventListener("click", () => launchGame(game));
    content.append(status, button);
  }

  card.append(picture, content);
  return card;
}

function renderGames() {
  shopGrid.replaceChildren();
  libraryGrid.replaceChildren();

  if (GAMES.length === 0) {
    const note = emptyState("Add your games to the GAMES list in script.js.");
    shopGrid.appendChild(note);
    libraryGrid.appendChild(note.cloneNode(true));
    libraryCount.textContent = "0 UNLOCKED";
    return;
  }

  // Owned games belong exclusively in My Games, never in the Shop.
  // Free games are considered owned by isOwned() and appear in the library too.
  const shopGames = GAMES.filter(game => !isOwned(game));
  const ownedGames = GAMES.filter(isOwned);

  if (shopGames.length === 0) {
    shopGrid.appendChild(emptyState("You've unlocked every game! Check My Games to play your collection."));
  } else {
    shopGames.forEach(game => shopGrid.appendChild(makeGameCard(game, "shop")));
  }

  libraryCount.textContent = `${ownedGames.length} UNLOCKED`;

  if (ownedGames.length === 0) {
    libraryGrid.appendChild(emptyState("No games unlocked yet. Play Plinko Plonky and visit the shop!"));
  } else {
    ownedGames.forEach(game => libraryGrid.appendChild(makeGameCard(game, "library")));
  }
}

function emptyState(message) {
  const note = document.createElement("div");
  note.className = "empty-state";
  note.textContent = message;
  return note;
}

function buyGame(game) {
  if (isOwned(game)) return;
  if (state.credits < game.price) {
    plinkoStatus.textContent = `You need ${game.price - state.credits} more credits for ${game.name}.`;
    return;
  }

  state.credits -= game.price;
  state.owned.push(game.name);
  saveState();
  renderGames();
  plinkoStatus.textContent = `${game.name} unlocked! It's waiting in My Games.`;
}

async function launchGame(game) {
  const gameTab = window.open("about:blank", "_blank");
  if (!gameTab) {
    alert("Please allow pop-ups for this GameHub website, then try again.");
    return;
  }

  const gameURL = new URL(game.html, document.baseURI);

  // Direct file navigation is needed when testing from file:// because
  // browsers block fetch() for local files. Hosted sites use about:blank.
  if (window.location.protocol === "file:") {
    gameTab.location.href = gameURL.href;
    return;
  }

  try {
    gameTab.document.open();
    gameTab.document.write(`<!doctype html><title>Loading ${escapeHTML(game.name)}</title><body style="margin:0;background:#17150f;color:#f5edcf;font:22px monospace;padding:30px">Loading ${escapeHTML(game.name)}...</body>`);
    gameTab.document.close();

    const response = await fetch(gameURL.href);
    if (!response.ok) throw new Error(`Could not find ${game.html} (HTTP ${response.status}).`);

    let html = await response.text();
    const baseTag = `<base href="${escapeAttribute(new URL(".", gameURL).href)}">`;
    html = html.replace(/<base\b[^>]*>/gi, "");

    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, match => match + baseTag);
    } else if (/<html\b[^>]*>/i.test(html)) {
      html = html.replace(/<html\b[^>]*>/i, match => match + `<head>${baseTag}</head>`);
    } else {
      html = `<!doctype html><html><head>${baseTag}</head><body>${html}</body></html>`;
    }

    gameTab.document.open();
    gameTab.document.write(html);
    gameTab.document.close();
  } catch (error) {
    gameTab.document.open();
    gameTab.document.write(`<!doctype html><title>Game could not load</title><body style="margin:0;background:#17150f;color:#f5edcf;font:20px monospace;padding:30px"><h1>Game could not load</h1><p>${escapeHTML(error.message)}</p></body>`);
    gameTab.document.close();
  }
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function escapeAttribute(value) { return escapeHTML(value); }

// ---------- Plinko Plonky: paid drops + gravity-based physics ----------
const BOARD = {
  left: 105,
  right: 695,
  top: 54,
  slotsTop: 390,
  slotsBottom: 447
};
BOARD.slotWidth = (BOARD.right - BOARD.left) / 9;

const GRAVITY = 1120;              // pixels per second squared
const BALL_RADIUS = 7;
const PEG_RADIUS = 5;
const PEG_RESTITUTION = 0.64;
const MAX_ACTIVE_BALLS = 9;
const FIXED_STEP = 1 / 120;
const pegs = [];

// Alternating rows create the familiar Plinko zig-zag pattern.
for (let row = 0; row < 10; row++) {
  const count = row % 2 === 0 ? 11 : 10;
  const y = 86 + row * 29;
  const spacing = 51;
  const startX = 400 - ((count - 1) * spacing) / 2;
  for (let col = 0; col < count; col++) {
    pegs.push({ x: startX + col * spacing, y });
  }
}

let balls = [];
let aimX = 400;
let pointerAimX = null;
let accumulator = 0;
let previousFrameTime = 0;
let resultFlash = 0;
let lastLandedSlot = -1;
let soundEnabled = false;
let audioContext = null;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function updateAim(value) {
  aimX = clamp(Number(value) || 400, BOARD.left + 15, BOARD.right - 15);
  if (aimSlider) aimSlider.value = String(Math.round(aimX));
  if (aimReadout) {
    const percent = (aimX - BOARD.left) / (BOARD.right - BOARD.left);
    aimReadout.textContent = percent < 0.34 ? "LEFT" : percent > 0.66 ? "RIGHT" : "CENTER";
  }
}

function canvasXFromPointer(event) {
  const rect = canvas.getBoundingClientRect();
  return (event.clientX - rect.left) * (canvas.width / rect.width);
}

function playChime(frequency = 660, duration = 0.07) {
  if (!soundEnabled) return;
  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") audioContext.resume();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.025, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration);
  } catch (error) {
    // Audio is optional; the game works without it.
  }
}

function updateDropButtons() {
  const roomForOne = balls.length < MAX_ACTIVE_BALLS;
  const roomForThree = balls.length + 3 <= MAX_ACTIVE_BALLS;
  dropOneButton.disabled = state.credits < BALL_COST || !roomForOne;
  dropThreeButton.disabled = state.credits < BALL_COST * 3 || !roomForThree;
  dropOneButton.querySelector("small").textContent = state.credits < BALL_COST
    ? `NEED ${BALL_COST} CREDITS` : `1 BALL · ${BALL_COST} CREDITS`;
  dropThreeButton.querySelector("small").textContent = state.credits < BALL_COST * 3
    ? `NEED ${BALL_COST * 3} CREDITS` : `3 BALLS · ${BALL_COST * 3} CREDITS`;

  if (dailyBonusButton) {
    const claimed = state.lastBonusDate === todayKey();
    dailyBonusButton.disabled = claimed;
    dailyBonusButton.textContent = claimed
      ? "DAILY BONUS CLAIMED"
      : `DAILY BONUS +${DAILY_BONUS} CREDITS`;
  }
}

function dropBalls(amount) {
  const totalCost = BALL_COST * amount;
  if (state.credits < totalCost) {
    plinkoStatus.textContent = `You need ${totalCost - state.credits} more credits. Claim your daily bonus or land a better slot.`;
    return;
  }
  if (balls.length + amount > MAX_ACTIVE_BALLS) {
    plinkoStatus.textContent = "Let a few plonkies land before sending more!";
    return;
  }

  // Charge before creating any balls. There are no free or complimentary drops.
  state.credits -= totalCost;
  saveState();

  const offsets = amount === 1 ? [0] : amount === 3 ? [-18, 0, 18] : [0];
  for (let i = 0; i < amount; i++) {
    balls.push({
      x: clamp(aimX + offsets[i], BOARD.left + 15, BOARD.right - 15),
      y: 57,
      vx: (Math.random() - 0.5) * 24,
      vy: 0,
      radius: BALL_RADIUS,
      age: 0,
      hitPeg: false
    });
  }

  plinkoStatus.textContent = amount === 1
    ? `1 plonky dropped! ${BALL_COST} credits spent. Watch it bounce!`
    : `3 plonkies dropped! ${totalCost} credits spent. Good luck!`;
  playChime(530, 0.09);
  updateDropButtons();
}

function claimDailyBonus() {
  if (state.lastBonusDate === todayKey()) return;
  state.lastBonusDate = todayKey();
  state.credits += DAILY_BONUS;
  saveState();
  updateDropButtons();
  plinkoStatus.textContent = `Daily bonus claimed: +${DAILY_BONUS} credits! Every ball still costs ${BALL_COST} credits.`;
  playChime(820, 0.14);
}

function resolvePegCollision(ball, peg) {
  const dx = ball.x - peg.x;
  const dy = ball.y - peg.y;
  const minDistance = ball.radius + PEG_RADIUS;
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared >= minDistance * minDistance) return false;

  const distance = Math.sqrt(distanceSquared) || 0.001;
  const nx = dx / distance;
  const ny = dy / distance;

  // Push the ball out of the peg so it cannot sink or stick inside it.
  const overlap = minDistance - distance;
  ball.x += nx * (overlap + 0.15);
  ball.y += ny * (overlap + 0.15);

  const normalSpeed = ball.vx * nx + ball.vy * ny;
  if (normalSpeed < 0) {
    ball.vx -= (1 + PEG_RESTITUTION) * normalSpeed * nx;
    ball.vy -= (1 + PEG_RESTITUTION) * normalSpeed * ny;

    // A little surface friction keeps the bounce from looking perfectly elastic.
    ball.vx *= 0.985;
    ball.vy *= 0.99;
  }

  if (!ball.hitPeg) {
    ball.hitPeg = true;
    playChime(360 + Math.random() * 170, 0.025);
  }
  return true;
}

function physicsStep(ball, dt) {
  ball.age += dt;
  ball.vy += GRAVITY * dt;
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Outer side rails.
  const innerLeft = BOARD.left + BALL_RADIUS + 5;
  const innerRight = BOARD.right - BALL_RADIUS - 5;
  if (ball.x < innerLeft) {
    ball.x = innerLeft;
    ball.vx = Math.abs(ball.vx) * 0.62;
  } else if (ball.x > innerRight) {
    ball.x = innerRight;
    ball.vx = -Math.abs(ball.vx) * 0.62;
  }

  // Resolve peg overlaps in two passes for stable, natural-looking collisions.
  for (let pass = 0; pass < 2; pass++) {
    for (const peg of pegs) resolvePegCollision(ball, peg);
  }

  // Slot dividers guide the ball into an individual scoring pocket.
  const dividerTop = BOARD.slotsTop + 5;
  const dividerBottom = BOARD.slotsBottom - 5;
  if (ball.y + ball.radius > dividerTop && ball.y - ball.radius < dividerBottom) {
    for (let i = 1; i < 9; i++) {
      const dividerX = BOARD.left + i * BOARD.slotWidth;
      if (Math.abs(ball.x - dividerX) < ball.radius + 2) {
        if (ball.x < dividerX) {
          ball.x = dividerX - ball.radius - 2;
          if (ball.vx > 0) ball.vx = -ball.vx * 0.35;
        } else {
          ball.x = dividerX + ball.radius + 2;
          if (ball.vx < 0) ball.vx = -ball.vx * 0.35;
        }
      }
    }
  }

  // Air resistance gently limits sideways drift without cancelling gravity.
  ball.vx *= Math.pow(0.998, dt * 60);
  ball.vx = clamp(ball.vx, -330, 330);
  ball.vy = clamp(ball.vy, -420, 760);

  // Finish only after reaching the bottom of a pocket (or a safety timeout).
  if (ball.y + ball.radius >= BOARD.slotsBottom - 2 || ball.age > 12) {
    ball.x = clamp(ball.x, BOARD.left + 2, BOARD.right - 2);
    return true;
  }
  return false;
}

function finishBalls(finishedBalls) {
  if (finishedBalls.length === 0) return;
  let totalReward = 0;
  const landedSlots = [];

  for (const ball of finishedBalls) {
    const slot = clamp(Math.floor((ball.x - BOARD.left) / BOARD.slotWidth), 0, 8);
    const reward = REWARDS[slot];
    totalReward += reward;
    landedSlots.push({ slot, reward });
    lastLandedSlot = slot;
  }

  state.credits += totalReward;
  saveState();
  renderGames();
  resultFlash = 22;

  if (finishedBalls.length === 1) {
    const result = landedSlots[0];
    plinkoStatus.textContent = result.reward > 0
      ? `Pocket ${result.slot + 1}! You won ${result.reward} credits.`
      : `Pocket ${result.slot + 1} paid 0 credits. Try aiming for the middle pockets!`;
    playChime(result.reward >= 10 ? 900 : result.reward > 0 ? 650 : 300, 0.15);
  } else {
    plinkoStatus.textContent = `${finishedBalls.length} plonkies landed and paid ${totalReward} credits total!`;
    playChime(totalReward > 12 ? 900 : 620, 0.16);
  }
  updateDropButtons();
}

function drawBoard() {
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#121407";
  ctx.fillRect(0, 0, w, h);

  // Pixel-style gold outer frame.
  ctx.fillStyle = "#5a4717";
  ctx.fillRect(12, 12, w - 24, h - 24);
  ctx.fillStyle = "#f3cf58";
  ctx.fillRect(17, 17, w - 34, 5);
  ctx.fillRect(17, 17, 5, h - 34);
  ctx.fillRect(w - 22, 17, 5, h - 34);
  ctx.fillRect(17, h - 22, w - 34, 5);
  ctx.fillStyle = "#24220c";
  ctx.fillRect(27, 28, w - 54, h - 58);

  // Side rails.
  ctx.fillStyle = "#e4bd4c";
  ctx.fillRect(BOARD.left - 13, 42, 6, 350);
  ctx.fillRect(BOARD.right + 7, 42, 6, 350);

  // Drop marker and short aiming guide.
  const markerX = pointerAimX === null ? aimX : pointerAimX;
  ctx.save();
  ctx.strokeStyle = "rgba(112,229,196,.48)";
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 7]);
  ctx.beginPath();
  ctx.moveTo(markerX, 48);
  ctx.lineTo(markerX, 76);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#70e5c4";
  ctx.fillRect(markerX - 7, 38, 14, 8);
  ctx.fillRect(markerX - 4, 34, 8, 4);
  ctx.restore();

  // Pegs.
  for (const peg of pegs) {
    ctx.fillStyle = "#050604";
    ctx.fillRect(Math.round(peg.x - 6), Math.round(peg.y - 6), 13, 13);
    ctx.fillStyle = "#f6d977";
    ctx.fillRect(Math.round(peg.x - 4), Math.round(peg.y - 4), 9, 9);
    ctx.fillStyle = "#fff0b0";
    ctx.fillRect(Math.round(peg.x - 3), Math.round(peg.y - 3), 3, 3);
  }

  // Scoring pockets and separators.
  for (let i = 0; i < 9; i++) {
    const x = BOARD.left + i * BOARD.slotWidth;
    const isLast = i === lastLandedSlot && resultFlash > 0;
    const color = ["#82775a", "#73dbc0", "#73dbc0", "#f4a23c", "#f4a23c", "#f4a23c", "#73dbc0", "#73dbc0", "#82775a"][i];
    ctx.fillStyle = isLast ? "#55471b" : "#080907";
    ctx.fillRect(x + 1, BOARD.slotsTop, BOARD.slotWidth - 2, BOARD.slotsBottom - BOARD.slotsTop);
    ctx.fillStyle = color;
    ctx.fillRect(x + 4, BOARD.slotsTop + 4, BOARD.slotWidth - 8, 6);
    ctx.fillStyle = "#fff0bd";
    ctx.font = "bold 17px monospace";
    ctx.textAlign = "center";
    ctx.fillText(String(REWARDS[i]), x + BOARD.slotWidth / 2, BOARD.slotsTop + 34);
  }
  ctx.fillStyle = "#e4bd4c";
  for (let i = 1; i < 9; i++) {
    const dividerX = BOARD.left + i * BOARD.slotWidth;
    ctx.fillRect(dividerX - 2, BOARD.slotsTop + 5, 4, BOARD.slotsBottom - BOARD.slotsTop - 7);
  }
  ctx.textAlign = "left";
  ctx.fillStyle = "#d3bd72";
  ctx.font = "bold 12px monospace";
  ctx.fillText("TAP BOARD TO AIM", 33, 44);
  ctx.fillText(`COST: ${BALL_COST}`, 704, 44);

  // Pixel plonkies.
  for (const ball of balls) {
    const bx = Math.round(ball.x);
    const by = Math.round(ball.y);
    ctx.fillStyle = "#050604";
    ctx.fillRect(bx - 9, by - 9, 19, 19);
    ctx.fillStyle = "#ffdc68";
    ctx.fillRect(bx - 6, by - 6, 13, 13);
    ctx.fillStyle = "#fff5c7";
    ctx.fillRect(bx - 4, by - 5, 4, 4);
  }

  if (resultFlash > 0) resultFlash--;
}

function animate(timestamp) {
  if (!previousFrameTime) previousFrameTime = timestamp;
  const frameDelta = Math.min((timestamp - previousFrameTime) / 1000, 0.04);
  previousFrameTime = timestamp;
  accumulator += frameDelta;

  while (accumulator >= FIXED_STEP) {
    const finished = [];
    for (const ball of balls) {
      if (physicsStep(ball, FIXED_STEP)) finished.push(ball);
    }
    if (finished.length) {
      balls = balls.filter(ball => !finished.includes(ball));
      finishBalls(finished);
    }
    accumulator -= FIXED_STEP;
  }

  drawBoard();
  requestAnimationFrame(animate);
}

dropOneButton.addEventListener("click", () => dropBalls(1));
dropThreeButton.addEventListener("click", () => dropBalls(3));
dailyBonusButton?.addEventListener("click", claimDailyBonus);
aimSlider?.addEventListener("input", event => updateAim(event.target.value));

// Clicking or tapping the board selects the lane for the next drop.
canvas.addEventListener("pointermove", event => {
  const x = canvasXFromPointer(event);
  pointerAimX = clamp(x, BOARD.left + 15, BOARD.right - 15);
});
canvas.addEventListener("pointerleave", () => { pointerAimX = null; });
canvas.addEventListener("pointerdown", event => {
  updateAim(canvasXFromPointer(event));
  pointerAimX = null;
  playChime(470, 0.035);
});

// Arrow keys offer a precise keyboard alternative to the slider.
document.addEventListener("keydown", event => {
  if (event.target === aimSlider) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const step = event.shiftKey ? 25 : 10;
    updateAim(aimX + (event.key === "ArrowLeft" ? -step : step));
  }
});

document.getElementById("sound-toggle").addEventListener("click", event => {
  soundEnabled = !soundEnabled;
  event.currentTarget.textContent = soundEnabled ? "SOUND: ON" : "SOUND: OFF";
  event.currentTarget.setAttribute("aria-pressed", String(soundEnabled));
  if (soundEnabled) playChime(740, 0.08);
});

document.querySelectorAll("[data-scroll]").forEach(button => {
  button.addEventListener("click", () => {
    const target = document.getElementById(button.dataset.scroll);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

document.getElementById("auth-tab-signin").addEventListener("click", () => showAuthMode("signin"));
document.getElementById("auth-tab-signup").addEventListener("click", () => showAuthMode("signup"));
document.getElementById("signin-form").addEventListener("submit", handleSignIn);
document.getElementById("signup-form").addEventListener("submit", handleSignUp);
document.getElementById("sign-out").addEventListener("click", signOut);

updateAim(aimSlider?.value || 400);
drawBoard();
restoreLocalSession();
requestAnimationFrame(animate);
