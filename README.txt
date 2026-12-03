PLINKO PLONKY — SUPABASE + GITHUB PAGES EDITION
================================================

This is the complete static GameHub frontend wired to Supabase Auth and
Supabase database functions. GitHub Pages hosts the files. Supabase stores
accounts, profile credits, game unlocks, purchase records, daily bonuses and
server-selected Plinko rewards.

IMPORTANT
---------
1. This is a virtual-credit game only. Credits have no cash value.
2. Supabase's publishable key is safe to put in the browser when RLS and the
   included SQL functions are configured. NEVER put a secret key or
   service_role key in this project or in GitHub.
3. This project uses a database trigger to give a new account 25 starter
   credits. Each ball costs 5 credits. Three balls cost 15 credits. The daily
   bonus is 10 credits once per database calendar day.
4. The browser animates the Plinko balls using gravity and peg collisions,
   but the actual reward slots and payouts are selected by the Supabase
   database. The browser cannot choose its own payout.
5. Email confirmation may be enabled in Supabase. If it is enabled, players
   must click the confirmation link before signing in.

FILES
-----
index.html             GameHub page and email/username login forms
style.css              Pixel-art visual theme
script.js              Supabase Auth, shop, library and Plinko frontend
supabase-config.js     Supabase Project URL and Publishable key go here
supabase-schema.sql    Database tables, RLS, triggers and RPC functions
games/                 Put your HTML games here
images/                Put matching game cover images here

PART A — SET UP SUPABASE
------------------------
1. Create a project at https://supabase.com/.
2. Open the project's SQL Editor.
3. Open supabase-schema.sql from this folder, copy all of it, paste it into
   a new SQL query, and click Run.
   - The script is designed to be re-runnable for the tables/functions used
     here. Run it once after creating the project before testing sign-up.
   - It creates the Welcome Demo free catalog listing.
4. In Supabase, open Project Settings / API Keys (the exact menu label may
   vary). Copy the Project URL and the Publishable key. A legacy anon key
   also works.
5. Open supabase-config.js and replace the two placeholders:

   window.GAMEHUB_SUPABASE_CONFIG = {
     url: "https://YOUR_PROJECT_ID.supabase.co",
     publishableKey: "YOUR_SUPABASE_PUBLISHABLE_KEY"
   };

   Do not paste a secret key or service_role key here.
6. Open Authentication / URL Configuration in Supabase.
7. Set Site URL to your final GitHub Pages URL, for example:
   https://YOUR-GITHUB-NAME.github.io/plinko-plonky/
8. Add that exact URL to the Redirect URLs allow list as well.
9. Under Authentication / Providers, make sure Email is enabled. Decide
   whether to require email confirmation. For a real public site, keep
   confirmation enabled and configure email delivery appropriately.

PART B — PUBLISH WITH GITHUB PAGES
----------------------------------
1. Create a PUBLIC GitHub repository (for example: plinko-plonky).
2. Upload the CONTENTS of this folder to the repository root. index.html,
   style.css, script.js and supabase-config.js must be at the root.
3. In repository Settings / Pages, choose Deploy from a branch.
4. Choose branch main and folder /(root), then Save.
5. Wait for the Pages deployment to finish. Open the URL shown in Settings /
   Pages. It should look like:
   https://YOUR-GITHUB-NAME.github.io/plinko-plonky/
6. Add that exact website URL to the Supabase Site URL and Redirect URLs as
   described above. Reload the site and test sign-up.

PART C — HOW TO ADD A GAME
--------------------------
Each game needs one GAMES entry in script.js, a matching cover image, an HTML
file, and a row in Supabase's game_catalog.

Example files:
  images/My Racing Game.png
  games/My Racing Game/My Racing Game.html

Add this entry to the GAMES array near the top of script.js:

  {
    slug: "my-racing-game",
    name: "My Racing Game",
    description: "Race around your own little world.",
    image: "images/My Racing Game.png",
    html: "games/My Racing Game/My Racing Game.html"
  },

Then run this SQL in Supabase SQL Editor:

  insert into public.game_catalog (slug, name, price, active)
  values ('my-racing-game', 'My Racing Game', 45, true)
  on conflict (slug) do update
  set name = excluded.name,
      price = excluded.price,
      active = excluded.active;

The database price is authoritative; changing only the JavaScript does not
change the price used for purchases. Set price to 0 for a free game. Free
games appear directly in My Games and do not appear in the shop.

To remove a game from the shop without deleting old player ownership:
  update public.game_catalog set active = false where slug = 'my-racing-game';

To change a game's price:
  update public.game_catalog set price = 60 where slug = 'my-racing-game';

PART D — TEST CHECKLIST
-----------------------
1. Create a new player account with username, email and password.
2. If confirmation is enabled, click the email link and return to the Pages URL.
3. Sign in using email and password.
4. Confirm the new player has 25 credits.
5. Claim the +10 daily bonus once; try again and confirm it is blocked.
6. Play one ball; confirm 5 credits are charged and the server result is shown.
7. Play three balls; confirm 15 credits are charged before the animation.
8. Purchase a paid game; it should disappear from the shop and appear in My Games.
9. Sign out and sign into another account; its wallet and library should be separate.
10. Sign back in on another device/browser; the Supabase profile should restore.

TROUBLESHOOTING
---------------
- "Setup needed": check supabase-config.js and make sure the CDN script is
  allowed to load. Confirm the Project URL and Publishable/anon key are exact.
- Profile load / missing table errors: run supabase-schema.sql in the correct
  Supabase project.
- Sign-up email never arrives: check Supabase Authentication email settings
  and confirmation settings. Check spam and SMTP configuration.
- Email redirect fails: add the exact GitHub Pages URL, including repository
  path and trailing slash, to Supabase URL Configuration / Redirect URLs.
- Game is missing from the shop: confirm its slug exists in both the GAMES
  array and public.game_catalog, and that active = true.
- A game will not launch: make sure the file path and filename in script.js
  match the uploaded GitHub files exactly (including spaces and letter case).
- Browser popup blocked: allow pop-ups for the GameHub website.

SECURITY NOTES
--------------
- Never commit Supabase secret/service_role keys.
- The included RLS policies let signed-in users read only their own profile,
  unlocks and credit history. They cannot directly update balances or unlocks.
- Wallet changes happen through the included security-definer RPC functions.
- Keep the SQL function permissions and RLS policies in place.
- This is a starter implementation, not a professionally audited payment or
  gambling system. Do not add cash deposits, cash-out, prizes or real-money
  betting. Plinko uses random virtual-credit outcomes only.
