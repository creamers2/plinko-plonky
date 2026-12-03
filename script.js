/*
  PLINKO PLONKY — SUPABASE EDITION
  Supabase Auth handles accounts. Supabase RPC functions handle credits,
  purchases, the daily bonus, and Plinko outcomes. No wallet data is trusted
  from localStorage or browser-supplied prices/rewards.

  Add each game in GAMES below AND insert its slug/name/price into the
  Supabase public.game_catalog table. See README.txt.
*/

const GAMES = [
  {
    slug: "welcome-demo",
    name: "Welcome Demo",
    description: "A tiny sample game so you can test the launcher.",
    image: "images/Welcome Demo.png",
    html: "games/Welcome Demo/Welcome Demo.html"
  },
  // Add more entries like this after adding the game to Supabase game_catalog:
  // {
  //   slug: "my-racing-game",
  //   name: "My Racing Game",
  //   description: "Race around your own little world.",
  //   image: "images/My Racing Game.png",
  //   html: "games/My Racing Game/My Racing Game.html"
  // },
];

const SUPABASE_CONFIG = window.GAMEHUB_SUPABASE_CONFIG || {};
const supabaseSdk = window.supabase;
const configuredKey = SUPABASE_CONFIG.publishableKey || SUPABASE_CONFIG.anonKey || "";
const isConfigured =
  typeof SUPABASE_CONFIG.url === "string" &&
  SUPABASE_CONFIG.url.startsWith("https://") &&
  !/YOUR_|PLACEHOLDER/i.test(SUPABASE_CONFIG.url) &&
  typeof configuredKey === "string" &&
  configuredKey.length > 20 &&
  !/YOUR_|PLACEHOLDER/i.test(configuredKey);

const cloud = isConfigured && supabaseSdk && typeof supabaseSdk.createClient === "function"
  ? supabaseSdk.createClient(
      SUPABASE_CONFIG.url,
      SUPABASE_CONFIG.publishableKey || SUPABASE_CONFIG.anonKey,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    )
  : null;

const DAILY_BONUS = 10;
const BALL_COST = 5;
const REWARDS = [0, 2, 4, 7, 12, 7, 4, 2, 0];

let currentUser = null;
let state = { credits: 0, owned: [], lastBonusDate: "" };
let availableGames = [];
let authSubscription = null;
let activeRoll = null;
let rollRequestPending = false;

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

function setAuthMessage(message, isError = false) {
  const element = document.getElementById("auth-message");
  if (!element) return;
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
  setAuthMessage(signingUp
    ? "Create your player account to get started."
    : "Please sign in to continue.");
}

function lockHub(message = "Please sign in to continue.") {
  currentUser = null;
  state = { credits: 0, owned: [], lastBonusDate: "" };
  availableGames = [];
  balls = [];
  activeRoll = null;
  rollRequestPending = false;
  document.body.classList.add("auth-locked");
  document.getElementById("auth-screen").hidden = false;
  document.getElementById("active-username").textContent = "PLAYER";
  updateWallet();
  updateDropButtons();
  showAuthMode("signin");
  setAuthMessage(message);
}

function unlockHub() {
  document.body.classList.remove("auth-locked");
  document.getElementById("auth-screen").hidden = true;
}

function updateWallet() {
  headerCredits.textContent = Math.max(0, Number(state.credits) || 0).toLocaleString();
}

function todayKey() {
  // Supabase current_date is server-side; UTC avoids local timezone drift.
  return new Date().toISOString().slice(0, 10);
}

function isOwned(game) {
  return Number(game.price) === 0 || state.owned.includes(game.slug);
}

async function loadCloudState(user) {
  if (!cloud || !user) throw new Error("You must sign in first.");

  const [profileResult, unlockResult, catalogResult] = await Promise.all([
    cloud.from("profiles")
      .select("id, username, credits, last_bonus_date")
      .eq("id", user.id)
      .single(),
    cloud.from("game_unlocks")
      .select("game_slug")
      .eq("user_id", user.id),
    cloud.from("game_catalog")
      .select("slug, name, price, active")
      .eq("active", true)
  ]);

  if (profileResult.error) {
    throw new Error(`Could not load your player profile. Check that supabase-schema.sql ran successfully. ${profileResult.error.message}`);
  }
  if (unlockResult.error) throw unlockResult.error;
  if (catalogResult.error) throw catalogResult.error;

  const profile = profileResult.data;
  currentUser = { id: user.id, username: profile.username, email: user.email || "" };
  state = {
    credits: Number(profile.credits) || 0,
    owned: (unlockResult.data || []).map(row => row.game_slug),
    lastBonusDate: profile.last_bonus_date || ""
  };

  const catalogBySlug = new Map(
    (catalogResult.data || []).map(row => [row.slug, row])
  );

  // HTML/image paths remain in GAMES; actual names and prices come from DB.
  availableGames = GAMES.flatMap(localGame => {
    const listing = catalogBySlug.get(localGame.slug);
    if (!listing) return [];
    return [{
      ...localGame,
      name: listing.name,
      price: Number(listing.price)
    }];
  });

  document.getElementById("active-username").textContent = profile.username.toUpperCase();
  unlockHub();
  updateWallet();
  renderGames();
  updateDropButtons();
  plinkoStatus.textContent = `Welcome, ${profile.username}! Choose a drop position to play.`;
}

async function handleSignUp(event) {
  event.preventDefault();
  if (!cloud) {
    setAuthMessage("Supabase is not configured yet. Add your Project URL and Publishable key to supabase-config.js.", true);
    return;
  }

  const username = document.getElementById("signup-username").value.trim();
  const email = document.getElementById("signup-email").value.trim();
  const password = document.getElementById("signup-password").value;
  const confirm = document.getElementById("signup-confirm").value;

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
    const availability = await cloud.rpc("is_username_available", {
      p_username: username
    });
    if (availability.error) throw availability.error;
    if (!availability.data) {
      setAuthMessage("That username is already taken, or it is not valid. Try another one.", true);
      return;
    }

    const { data, error } = await cloud.auth.signUp({
      email,
      password,
      options: {
        data: { username },
        emailRedirectTo: window.location.origin + window.location.pathname
      }
    });

    if (error) throw error;

    document.getElementById("signup-form").reset();
    if (data.session && data.user) {
      await loadCloudState(data.user);
      setAuthMessage("Account created. Welcome to the arcade!");
    } else {
      showAuthMode("signin");
      document.getElementById("signin-email").value = email;
      setAuthMessage("Account created! Check your email for the confirmation link, then come back here and sign in.");
    }
  } catch (error) {
    console.error("Sign-up error:", error);
    setAuthMessage(error.message || "Could not create your account. Please try again.", true);
  } finally {
    submit.disabled = false;
    submit.textContent = "CREATE ACCOUNT →";
  }
}

async function handleSignIn(event) {
  event.preventDefault();
  if (!cloud) {
    setAuthMessage("Supabase is not configured yet. Add your Project URL and Publishable key to supabase-config.js.", true);
    return;
  }

  const email = document.getElementById("signin-email").value.trim();
  const password = document.getElementById("signin-password").value;
  const submit = document.querySelector("#signin-form .auth-submit");
  submit.disabled = true;
  submit.textContent = "CHECKING...";

  try {
    const { data, error } = await cloud.auth.signInWithPassword({ email, password });
    if (error) throw error;
    await loadCloudState(data.user);
    document.getElementById("signin-form").reset();
  } catch (error) {
    console.error("Sign-in error:", error);
    setAuthMessage(error.message || "Could not sign in. Check your email and password.", true);
  } finally {
    submit.disabled = false;
    submit.textContent = "ENTER THE ARCADE →";
  }
}

async function signOut() {
  if (!cloud) return lockHub();
  const { error } = await cloud.auth.signOut();
  if (error) {
    plinkoStatus.textContent = `Could not sign out: ${error.message}`;
    return;
  }
  lockHub("You have signed out. See you next time!");
  document.getElementById("signin-form").reset();
  document.getElementById("signup-form").reset();
  document.getElementById("signin-email").focus();
}

async function initializeAuth() {
  if (!cloud) {
    lockHub("Setup needed: add your Supabase Project URL and Publishable key in supabase-config.js, then reload this page.");
    return;
  }

  const { data, error } = await cloud.auth.getSession();
  if (error) {
    lockHub(`Could not restore your session: ${error.message}`);
    return;
  }

  if (data.session?.user) {
    try {
      await loadCloudState(data.session.user);
    } catch (loadError) {
      console.error(loadError);
      lockHub(loadError.message);
    }
  } else {
    lockHub("Please sign in or create an account to enter the arcade.");
  }

  const { data: listener } = cloud.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      lockHub("You have signed out. See you next time!");
    }
  });
  authSubscription = listener.subscription;
}

function emptyState(message) {
  const note = document.createElement("div");
  note.className = "empty-state";
  note.textContent = message;
  return note;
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
    priceText.textContent = `◆ ${game.price} CREDITS`;
    price.appendChild(priceText);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "pixel-button orange";
    button.textContent = state.credits >= game.price ? "UNLOCK GAME" : "NEED MORE CREDITS";
    button.disabled = state.credits < game.price;
    button.addEventListener("click", () => buyGame(game));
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

  const shopGames = availableGames.filter(game => !isOwned(game));
  const ownedGames = availableGames.filter(game => isOwned(game));

  if (shopGames.length === 0) {
    shopGrid.appendChild(emptyState(availableGames.length
      ? "You've unlocked every available game! Check My Games to play your collection."
      : "No games are configured yet. Add a game to script.js and the Supabase game_catalog."));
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

async function buyGame(game) {
  if (!currentUser || isOwned(game)) return;
  if (rollRequestPending || activeRoll) {
    plinkoStatus.textContent = "Finish the current Plinko roll before purchasing a game.";
    return;
  }
  if (state.credits < game.price) {
    plinkoStatus.textContent = `You need ${game.price - state.credits} more credits for ${game.name}.`;
    return;
  }

  plinkoStatus.textContent = `Unlocking ${game.name}...`;
  try {
    const { error } = await cloud.rpc("buy_game", { p_slug: game.slug });
    if (error) throw error;
    const { data: userData, error: userError } = await cloud.auth.getUser();
    if (userError) throw userError;
    await loadCloudState(userData.user);
    plinkoStatus.textContent = `${game.name} unlocked! It's waiting in My Games.`;
  } catch (error) {
    console.error("Purchase error:", error);
    plinkoStatus.textContent = error.message || "Could not purchase this game.";
  }
}

async function launchGame(game) {
  if (!isOwned(game)) {
    plinkoStatus.textContent = "Unlock this game before playing it.";
    return;
  }
  const gameTab = window.open("about:blank", "_blank");
  if (!gameTab) {
    alert("Please allow pop-ups for this GameHub website, then try again.");
    return;
  }

  const gameURL = new URL(game.html, document.baseURI);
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
  const busy = rollRequestPending || Boolean(activeRoll);
  const roomForOne = !busy && balls.length === 0;
  const roomForThree = !busy && balls.length === 0;
  dropOneButton.disabled = !currentUser || state.credits < BALL_COST || !roomForOne;
  dropThreeButton.disabled = !currentUser || state.credits < BALL_COST * 3 || !roomForThree;
  dropOneButton.querySelector("small").textContent = state.credits < BALL_COST
    ? `NEED ${BALL_COST} CREDITS` : `1 BALL · ${BALL_COST} CREDITS`;
  dropThreeButton.querySelector("small").textContent = state.credits < BALL_COST * 3
    ? `NEED ${BALL_COST * 3} CREDITS` : `3 BALLS · ${BALL_COST * 3} CREDITS`;

  if (dailyBonusButton) {
    const claimed = state.lastBonusDate === todayKey();
    dailyBonusButton.disabled = !currentUser || claimed || busy;
    dailyBonusButton.textContent = claimed
      ? "DAILY BONUS CLAIMED"
      : `DAILY BONUS +${DAILY_BONUS} CREDITS`;
  }
}

async function dropBalls(amount) {
  if (!currentUser || !cloud) return;
  if (rollRequestPending || activeRoll || balls.length > 0) {
    plinkoStatus.textContent = "Let the current plonkies finish before starting another roll!";
    return;
  }

  const totalCost = BALL_COST * amount;
  if (![1, 3].includes(amount)) return;
  if (state.credits < totalCost) {
    plinkoStatus.textContent = `You need ${totalCost - state.credits} more credits. Claim your daily bonus or try another time.`;
    return;
  }

  rollRequestPending = true;
  updateDropButtons();
  plinkoStatus.textContent = `Charging ${totalCost} credits and preparing your drop...`;

  try {
    // Supabase deducts the credits and chooses the winning pockets server-side.
    const { data, error } = await cloud.rpc("play_plinko", { p_balls: amount });
    if (error) throw error;
    if (!data || !Array.isArray(data.results) || data.results.length !== amount) {
      throw new Error("The Plinko server returned an invalid result. Please refresh and check your balance.");
    }

    state.credits = Number(data.credits_after_charge);
    updateWallet();

    activeRoll = {
      remaining: amount,
      finalCredits: Number(data.credits),
      payout: Number(data.payout),
      results: data.results
    };

    const offsets = amount === 1 ? [0] : [-18, 0, 18];
    data.results.forEach((result, index) => {
      const slot = clamp(Number(result.slot), 0, 8);
      const reward = Math.max(0, Number(result.reward) || 0);
      balls.push({
        x: clamp(aimX + offsets[index], BOARD.left + 15, BOARD.right - 15),
        y: 57,
        vx: (Math.random() - 0.5) * 24,
        vy: 0,
        radius: BALL_RADIUS,
        age: 0,
        hitPeg: false,
        targetSlot: slot,
        reward,
        roll: activeRoll
      });
    });

    plinkoStatus.textContent = amount === 1
      ? `1 plonky dropped! ${BALL_COST} credits spent. Watch it bounce!`
      : `3 plonkies dropped! ${totalCost} credits spent. Watch them bounce!`;
    playChime(530, 0.09);
  } catch (error) {
    console.error("Plinko RPC error:", error);
    plinkoStatus.textContent = error.message || "The drop could not be started.";
  } finally {
    rollRequestPending = false;
    updateDropButtons();
  }
}

async function claimDailyBonus() {
  if (!currentUser || !cloud || state.lastBonusDate === todayKey()) return;
  if (rollRequestPending || activeRoll) {
    plinkoStatus.textContent = "Finish the current Plinko roll before claiming your daily bonus.";
    return;
  }
  dailyBonusButton.disabled = true;
  plinkoStatus.textContent = "Checking your daily bonus...";

  try {
    const { error } = await cloud.rpc("claim_daily_bonus");
    if (error) throw error;
    const { data: userData, error: userError } = await cloud.auth.getUser();
    if (userError) throw userError;
    await loadCloudState(userData.user);
    plinkoStatus.textContent = `Daily bonus claimed: +${DAILY_BONUS} credits! Every ball still costs ${BALL_COST} credits.`;
    playChime(820, 0.14);
  } catch (error) {
    console.error("Daily bonus error:", error);
    plinkoStatus.textContent = error.message || "Could not claim your daily bonus.";
    updateDropButtons();
  }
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
  // The server has already selected this ball's slot. A gentle horizontal
  // guide keeps the physical animation aligned with that authoritative result.
  const targetX = BOARD.left + (ball.targetSlot + 0.5) * BOARD.slotWidth;
  const guideStrength = clamp((ball.y - 175) / 180, 0, 1);
  if (guideStrength > 0) {
    const steering = clamp((targetX - ball.x) * 2.5 - ball.vx * 0.9, -620, 620);
    ball.vx += steering * guideStrength * dt;
  }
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

  // At the pocket entrance, center the ball in the server-selected lane.
  // Its route above still uses gravity and physical peg collisions.
  if (ball.y >= BOARD.slotsTop - 14) {
    ball.x = BOARD.left + (ball.targetSlot + 0.5) * BOARD.slotWidth;
    ball.vx *= 0.15;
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

  let landedPayout = 0;
  for (const ball of finishedBalls) {
    const slot = clamp(Number(ball.targetSlot), 0, 8);
    const reward = Math.max(0, Number(ball.reward) || 0);
    landedPayout += reward;
    lastLandedSlot = slot;
  }

  const roll = finishedBalls[0].roll;
  if (roll) {
    roll.remaining -= finishedBalls.length;
    roll.payoutShown = (roll.payoutShown || 0) + landedPayout;
  }

  resultFlash = 22;
  if (finishedBalls.length === 1) {
    const resultBall = finishedBalls[0];
    plinkoStatus.textContent = resultBall.reward > 0
      ? `Pocket ${resultBall.targetSlot + 1}! You won ${resultBall.reward} credits.`
      : `Pocket ${resultBall.targetSlot + 1} paid 0 credits. Every ball still costs ${BALL_COST} credits.`;
    playChime(resultBall.reward >= 10 ? 900 : resultBall.reward > 0 ? 650 : 300, 0.15);
  } else {
    plinkoStatus.textContent = `${finishedBalls.length} plonkies landed. Counting your server-confirmed payout...`;
    playChime(landedPayout > 12 ? 900 : 620, 0.16);
  }

  if (roll && roll.remaining <= 0) {
    // The server has already applied the payout. Now reveal the final balance
    // after the on-screen balls have landed, then refresh from the database.
    state.credits = roll.finalCredits;
    activeRoll = null;
    updateWallet();
    updateDropButtons();
    renderGames();
    plinkoStatus.textContent = roll.payout > 0
      ? `All plonkies landed! Your server-confirmed payout was ${roll.payout} credits.`
      : "All plonkies landed. This roll paid 0 credits. Good luck next time!";

    cloud.auth.getUser().then(({ data, error }) => {
      if (!error && data.user) return loadCloudState(data.user);
    }).catch(error => console.warn("Could not refresh player wallet:", error));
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
updateWallet();
updateDropButtons();
initializeAuth().catch(error => {
  console.error("GameHub initialization error:", error);
  lockHub(error.message || "Could not connect to Supabase.");
});
requestAnimationFrame(animate);
