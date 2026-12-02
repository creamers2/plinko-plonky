PLINKO PLONKY — PIXEL ARCADE GAME HUB

HOW TO USE
1. Open index.html in a browser to test it locally.
2. For a real website, upload the whole folder contents to your static host, preserving the folder structure.
3. Allow pop-ups for the site so games can open in a new tab.

HOW TO ADD A GAME
1. Make a folder inside games with the exact game name.
2. Put an HTML file inside that folder with the exact same name as the folder.
   Example: games/My Racing Game/My Racing Game.html
3. Put a cover image inside images with the same name. PNG, JPG, JPEG and WebP are supported.
   Example: images/My Racing Game.png
4. Open script.js and add an entry to the GAMES array:

  {
    name: "My Racing Game",
    description: "Race around your own little world.",
    price: 45,
    image: "images/My Racing Game.png",
    html: "games/My Racing Game/My Racing Game.html"
  },

Set price to 0 for a free game. The sample Welcome Demo is free and included so you can test the launcher.

REQUIRED SIGN-IN / SIGN-UP
1. Visitors must sign in or create an account before the hub becomes visible.
2. Usernames must be 3–20 characters using letters, numbers or underscores.
3. Passwords must contain at least 8 characters.
4. The sign-in session remains active in that browser until the visitor signs out.
5. Each local account has its own credits and unlocked-game library.
6. Passwords are stored as salted PBKDF2-SHA-256 hashes rather than plain text.

IMPORTANT AUTHENTICATION LIMITATION
This static version uses browser localStorage for accounts, sessions, credits and unlocks. Accounts exist only in the current browser profile on the current device. They do not sync across devices or visitors. Client-side-only authentication is not secure access control: a technically knowledgeable visitor can edit browser storage or bypass the page gate. Do not use this local account mode for a public production website or valuable balances. For real public accounts, connect a server-side authentication provider and database (for example Supabase Auth plus database rules) and store credits/unlocks on the server.

CHILD-FRIENDLY ECONOMY
Every Plinko ball costs 5 credits. The 3-ball roll costs 15 credits and deducts the full price before launching. New browser profiles receive 25 starter credits once, and can claim a 10-credit daily bonus once per local calendar day. Pockets pay 0, 2, 4, 7 or 12 credits. Credits are virtual play points only and have no cash value. This starter does not sell credits or connect to payments.

PLINKO CONTROLS
- Tap or click the board to choose the horizontal drop position.
- Use the DROP POSITION slider for precise aiming.
- Arrow keys move the aim position; hold Shift for larger steps.
- DROP!! launches one ball for 5 credits.
- ROLL! launches three balls for 15 credits.
- Balls accelerate downward under gravity and bounce off the pegs and pocket dividers.
- The daily bonus awards credits, not free balls. Every launched ball always costs credits.

LOCAL TESTING NOTE
When opening index.html directly with file://, the launcher opens the selected game file directly because browsers block fetch() from local files. On a hosted website, games are loaded into an about:blank tab.
