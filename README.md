# Knowledge Manager

A personal knowledge base where notes are nodes in a graph. Each note has markdown
content and a set of tags, and notes are joined by **named, directed links**
("CPU _contains_ Cache", "Cache _speeds up_ Memory access"). You edit notes in a
markdown editor and arrange them on a graph canvas. Tags form a tree of fields of
knowledge, and each field gains EXP and levels as you write about it.

Each device keeps **its own copy** of the graph and works on it right there, also
offline: the browser holds it in a database file of its own, and the Android app on
the phone. One small server, **the hub**, keeps the versions you push to it, like a
remote repository, and serves the web app. Others see your changes only after you push
and they pull.

The app has a dark look with a sense of depth: panels and cards sit raised above the
page with soft shadows, buttons lift a little under the pointer, text fields are sunk
in, and menus and the command palette float over a slight blur.

Setup and configuration: **[INSTALL.md](INSTALL.md)**.

## Contents

- [Notes](#notes)
- [Links](#links)
- [Full and short names](#full-and-short-names)
- [Wikilinks](#wikilinks)
- [Graph view](#graph-view)
- [Tags and fields](#tags-and-fields)
- [5 Whys](#5-whys)
- [Review today](#review-today)
- [Learning statistics](#learning-statistics)
- [Link check](#link-check)
- [Finding things](#finding-things)
- [Keyboard and commands](#keyboard-and-commands)
- [Settings](#settings)
- [Sync between devices](#sync-between-devices)
- [Phone](#phone)
- [New versions of the app](#new-versions-of-the-app)
- [Files and export](#files-and-export)
- [Languages](#languages)
- [How data is stored](#how-data-is-stored)

## Notes

A note (node) has a **title**, **markdown content**, **tags**, **links** and optional
**properties**.

- **Markdown editor** with three modes: _Edit_, _Split_ (editor and preview side by
  side; how a note opens, except on a narrow screen) and _Preview_. The preview supports GitHub-flavoured markdown (tables, task
  lists, strikethrough).
- **Autosave.** Changes save as you type, into this device's copy; the header shows
  _Saved_, _Unsaved_, _Saving…_ or _Save failed_.
- **Properties**: a JSON object for anything structured you want to keep on a note. It
  saves as you type too, once it is valid JSON.
- **Vim mode** (optional, per device) for the title and the content. A small indicator
  shows whether the keyboard is typing Latin letters, which matters with Vietnamese
  input methods (Telex/VNI) that turn vim commands into letters.
- **Quick focus**: `Alt+K` jumps to the title and `Alt+J` to the content; `Enter` in the
  title moves to the content.
- Deleting a note asks first and also removes its links. **Undo** brings it back with
  its links, tags and 5 Whys: press the button in the message that appears, or
  `Alt+Shift+Z`, which takes back your latest deletes and link moves one by one (notes, links and tags)
  until the page is reloaded.

## Links

Links are directed and named: _from_ → **relation** → _to_. The relation is free text
(`contains`, `depends on`, `thuộc về`, ...), so you use your own vocabulary.

- Create a link on the note page (pick the direction, the relation and the other note),
  or on the graph by dragging from one dot to another.
- A note page lists **outgoing** and **incoming** links; click one to go to the other
  note.
- **Local graph**: the note page also shows a small graph of the note and the notes up
  to 1, 2 or 3 links away (its own depth setting, remembered on the device). It arranges
  itself; click a dot to open that note. The panel folds away.
- Rename a link in place (double-click it on the graph, or use its menu), or delete it.
- Move a link to another note: on the graph, drag the link itself onto another dot;
  the end nearer to where you grabbed it moves. Let go anywhere else and the link goes back; undo works here too.
- Two notes can have several links between them, in either direction, and a note can
  link to itself. Each one is drawn separately.

## Full and short names

A note can have a second, short name under its title: _Instruction Set Architecture_ and
`ISA`. Only one is shown at a time, in the graph, the lists and wikilinks alike; each note
remembers which. `Alt+Shift+S` jumps to the short name. Switch the name shown with **Show short name** on the note's page (`Alt+S`) or from
the note's right-click menu. The choice syncs with the note. Search, **Go to Note** and
wikilinks find the note by either name.

## Wikilinks

Write `[[Title]]` in a note's content to point to another note, or `[[Title|other text]]`
to show different words. In the preview (and on the phone) it is a link to that note. A
wikilink is only a link in the text: it doesn't add a link to the graph.

- **Typing `[[`** suggests note names; pick one to complete it.
- **Short names work too:** `[[ISA]]` and `[[Instruction Set Architecture]]` open the same
  note, and both show the name that note shows. Words of your own after `|` stay.
- **Mentions are linked for you.** When you leave a note you edited, words in it that
  are another note's title become wikilinks (any case: `redis` becomes
  `[[Redis|redis]]`, so the text reads the same). Adding a note on the graph, or
  renaming one and leaving it, does the same in every other note that mentions it.
  Titles shorter than 3 letters, and titles with `[`, `]` or `|`, are never linked
  this way.
- **Renaming a note** rewrites `[[Old title]]` to `[[New title]]` in every other note,
  once you leave it (or the next time the app starts, if you closed it first). Not when
  another note has the old name (as title or short name) or the new title: those links may
  mean that one.
- **Short names** are linked and rewritten the same way, but only as they are written: with
  the short name `CAN`, the word "can" is left alone. If a short name is also another
  note's title, `[[...]]` opens the note with that title.
- Code, existing links, web and e-mail addresses and HTML are left alone, and so are
  words joined to others by `-` or `.` (`redis-cli`). Inside a table only an exact match
  is linked (`|` would split the cell). A `[[Title]]` that matches no
  note stays plain text.
- With two notes of the same title, a wikilink goes to the older one.

## Graph view

The home screen shows all notes as dots on a 2D canvas.

- **Dots arrange themselves.** Links pull the notes they join together, every dot pushes
  the others away, a light pull keeps the graph centred, and dots never overlap. Drag a
  dot and its neighbours follow; let go and the graph settles again. The
  graph opens the way it was left on this device (and makes room for what is new since); that is never synced, so it doesn't
  count as a change to push.
- **Or arrange them by hand**: turn _Arrange automatically_ off in the graph settings.
  Then dots stay where you put them and positions are saved; dragging a dot gently
  pushes nearby dots aside, and they settle back once you move on.
- **Size shows connections.** The best-linked note gets the biggest dot and the
  least-linked the smallest, so hubs stand out even in a small graph.
- **Dots are coloured by their tags.** A note with several tags shows their colours
  mixed into one. A note without a coloured tag takes a paler blend from the notes it is linked to,
  fading with each step; if nothing reaches it, it stays grey. You can turn the colours off
  in the graph settings.
- **Dots look round**: each is shaded like a small lit ball with a soft shadow, on a
  dotted floor that darkens toward the edges. Turn _3D shading_ off in the graph
  settings for flat dots. It starts off on touch screens, and on graphs of more than
  300 notes the dots are always drawn flat.
- **Hover a dot** to highlight it, its links and its neighbours, and to dim the rest.
- **Find the path between two notes**: right-click a dot and choose _Find Path To…_, or
  select two dots and press `Alt+P` (with one selected it starts there, with none it asks
  for both). The fewest
  links joining them light up, the rest dims, and a box lists every note and link on the
  way; `↑` marks a link followed against its arrow. Wikilinks don't count. `Escape` closes it.
- **Names hide when zoomed out** to keep the picture readable.
- Double-click a dot to open the note, or press `Enter` on a dot (`Tab` moves through
  them) or with one dot selected. On the phone app a single tap opens it. Right-click a
  dot for _Open, Rename, Tags, Reveal in Graph, Find Path To, Copy Title, Copy Link, Delete_.
  Right-click a link for _Rename, Open either end, Delete_; a dashed wikilink for _Open
  either end, Create a Link_; the empty canvas for _New Node Here, Fit Graph to Screen,
  Graph Settings_. The local graph on a note's page has the dot and link menus too.
- `Delete` or `Backspace` removes the selected link. With dots selected it asks first, then
  deletes the dots; right-click a selection of several dots to do the same.
- **Centre dots stand out**: the best-linked notes get a ring and a glow. Choose how many
  in the graph settings (5 at first, 0 for none).
- **The view is kept**: coming back to the graph (from a note, say) shows it zoomed and
  panned as you left it.
- A minimap, zoom controls and _Fit to screen_ (`Shift+1`).
- **Arrange anew** (`Shift+2`, or the button under the zoom controls): gathers the dots in
  the middle and lets them spread out again, a little differently each time. Not in the
  phone app, nor when arranging by hand.
- **Graph settings** (gear button): dot sizes, shading, text size and strength of node and link
  names, line thickness, arrows on/off, wikilinks on/off (drawn as faint dashed lines:
  they don't pull dots together or change dot sizes, and none is drawn where a real link
  already joins the two notes), link names on/off, the forces (pull to the
  centre, push apart, link pull, link length), and, when arranging by hand, how strongly
  dragging pushes other dots. Changes apply immediately and are saved on that device.
- A **3D view** is parked as an unfinished experiment and hidden. To try it, run
  `localStorage.setItem('km.experimental3d', '1')` in the browser console and reload: a
  _2D | 3D_ switch (and `Shift+3`) appears. You can look around, but it doesn't create
  links or save a layout.

## Tags and fields

One tag tree is shared by all notes, and a note can have any number of tags.

- **Tags page**: create tags, nest them by drag and drop, rename them, give any tag a
  colour (tags below it without their own get shades of it), and move them to the top level.
- On a note, add tags by dragging them from the tag palette, from the _+ tag_ picker, or
  with `Alt+G`.

Every tag is also a **field of knowledge** with EXP and a level. The sidebar lists your
fields with a progress bar; parents include everything under them.

- A note adds EXP to each of its tags and their parent tags: a base amount, plus a
  bonus for longer content (capped, so padding doesn't pay), plus a bonus for its
  answered 5 Whys questions, plus a bonus for each other note it is linked to (capped).
  Both ends of a link earn it; two links between the same notes count once, and
  `[[wikilinks]]` in the text don't count.
- Deeper 5 Whys answers are worth more: each level down earns twice the one above.
- **Bottlenecks**: listing notes alone doesn't make an expert. At levels 3, 6, 9 and so on a
  field stops until it is deep enough: it needs EXP from its notes' text **and** from their
  5 Whys, more of both each time (together 10% of the next level's EXP at level 3, up to
  half of it from level 15), spread over at least as many notes as the level's number (6 at
  level 6), as one note counts only up to its share. Nearly all of it comes from 5 Whys; the
  text only needs a little. A red "!" marks a stuck field; point at it (or tap it) to see
  what is still missing. EXP earned meanwhile is kept, so breaking through can bring several
  levels at once.
- Reaching a new level shows a short celebration.
- The numbers (EXP per note, bonuses, level thresholds) are set on the hub and handed to
  every device; see [INSTALL.md](INSTALL.md#fields-and-levels-table).

## 5 Whys

A way to test your own understanding of a note. An AI asks "why?" about what you wrote,
then "why?" about your answer, and so on until you reach the root. You can use any AI
chat; the app doesn't call an AI itself.

1. On a note, open **5 Whys** (`Alt+W`) and copy the prompt (English or Vietnamese). It
   contains the note's title, content, links and earlier sessions.
2. Paste it into a new chat (ChatGPT, Claude, Gemini, ...). The AI asks one question at a
   time and you answer in your own words. You can ask it to dig deeper into your last
   answer, or to move to another point of the note.
3. Type `end`. The AI replies with the session as JSON. Paste the whole reply into the
   app; it finds the JSON, shows a preview, and saves it.

Each note keeps all its sessions. A session is shown as a tree (deeper whys under the
why they dig into) with a summary and a conclusion. You can edit every question, answer
and takeaway, add or remove whys, or edit the session as JSON. Answered whys add EXP to
the note's fields.

## Review today

Spaced repetition on its own tab (the stacked-cards icon, `Alt+3`), built around how
deeply you have dug into each note. The icon shows how many cards are due.

- **Dig deeper**: a note with few answered whys (fewer than 3, or none 3 levels deep)
  asks for another 5 Whys round. Notes with the least EXP come first.
- **Link these?**: two well-dug notes that aren't linked yet are suggested as a pair, to
  see whether they relate. The pairs change each day.
- Each day has at most 6 dig-deeper and 2 link cards. Cards you didn't get to stay
  first the next day; new ones only fill the free places. Once you have answered the
  day's cards, the tab says you're done for today.
- Each card has a shortcut: **Start 5 Whys** opens the note with its 5 Whys already
  open, and **Link them…** asks for the relation's name and links the pair right there.
  Neither answers the card for you.
- Answer a card with **Done** or **Again**. Done brings it back after 1, 3, 7, 14, 30, 60
  and then 120 days; Again starts it over (tomorrow). Linking a suggested pair, or
  digging a note deep enough, ends its card. After an answer the keyboard focus moves on
  to the next card, and a line shows how many of today's cards are done ("2 of 8 today").

Review progress is part of your data, so it travels with push and pull. The phone app
only views, so it has no review tab.

### AI review

If the hub has a key for an AI service (DeepSeek by default), the hub also has an AI
review up to three notes a day: the one you last worked on, one in a field stuck at a
bottleneck, and one at random. The AI gets the note's text and tags, its links with the start of
the notes they lead to, and its 5 Whys, and comments on what is right, wrong or missing.
It only reviews: it changes nothing and there is no chat.

To have a note reviewed at once, press **Review this note** on its page (`Alt+R`), up to 20
times a day. That works for any note with text or 5 Whys, changed or not. You can leave the
page while the AI is at work.

The reviews show on the Review tab and on the note's own page, where older ones stay.
Notes with neither text nor 5 Whys are skipped, and the daily review leaves a note that
hasn't changed alone for 30 days. The hub reads the newest version you pushed, so push to have
new work reviewed. The reviews stay on the hub, outside your graph, so they never cause
changes to push.

## Learning statistics

On their own tab (the bar chart icon, `Alt+4`; on a phone-sized screen, from the Fields
tab):

- **New notes per week** for the last 12 weeks, as bars and as a table. Notes deleted
  since don't count.
- **Fields that levelled up**, week by week. No history is kept for this: it is worked
  out from when each note, tag, 5 Whys session and link was added, with the notes' text as
  it is now. Text you add to an old note therefore counts from that note's first day.
- **Fields left alone**: fields where no note was added, edited, linked or dug into for
  two weeks or more, the longest first.

The phone app has no statistics.

## Link check

Copies a prompt (`Alt+Shift+L`) that asks an AI chat to fact-check the links around a
note: whether each relation is true, points the right way and uses the right word. You
pick how far out to look (the note's direct neighbours, or more levels). The prompt
includes the titles, tags and content of those notes. The AI gives every link a verdict
(correct, needs a fix, wrong, or unsure) and suggests the concrete change.

## Finding things

- **Sidebar**: all notes, most recently edited first, with a search
  (`Ctrl+Shift+F`) through titles, short names and text, offline too and on the phone. Every word must
  be in the note; a match in the text shows the words around it. Typing without accents
  works: `duong` finds _đường_.
- **Go to Note** (`Ctrl+P`): type part of a title or short name and press Enter.
- **Command palette** (`F1` or `Ctrl+Shift+P`): every action, with recently used
  commands first.
- **Reveal in Graph** (from a note's menu): opens the graph centred on that note.

## Keyboard and commands

Most actions are commands, with shortcuts in the style of VS Code. The **Keyboard
Shortcuts** page (`Ctrl+K Ctrl+S`) lists them all; you can search, add, change, remove
or reset any binding, including two-step chords such as `Ctrl+K V`. Conflicts are shown.

| Action                                          | Shortcut                                               |
| ----------------------------------------------- | ------------------------------------------------------ |
| Command palette                                 | `F1`, `Ctrl+Shift+P`                                   |
| Go to note                                      | `Ctrl+P`                                               |
| New note                                        | `Alt+N`                                                |
| Rename note                                     | `F2`                                                   |
| Add link / add tag                              | `Alt+L` / `Alt+G`                                      |
| 5 Whys / copy its prompt                        | `Alt+W` / `Alt+Shift+W`                                |
| Copy link check prompt                          | `Alt+Shift+L`                                          |
| Ask the AI to review this note                  | `Alt+R`                                                |
| Next mode: edit, split, preview                 | `Alt+V` (or `Ctrl+K E` / `Ctrl+K V` / `Ctrl+K Ctrl+V`) |
| Save now (also stops the browser's _Save page_) | `Ctrl+S`                                               |
| Graph / Tags / Review / Statistics              | `Alt+1` / `Alt+2` / `Alt+3` / `Alt+4`                  |
| Fit graph, zoom in, zoom out                    | `Shift+1`, `=`, `-`                                    |
| Arrange the graph anew                          | `Shift+2`                                              |
| Find the path between two notes                 | `Alt+P`                                                |
| Toggle sidebar                                  | `Ctrl+B`                                               |

On macOS, `Ctrl` is `Cmd`, and the `Alt+` shortcuts are `Ctrl+Alt+` (or `Ctrl+` for the
page switches), because `Option+letter` types characters there.

## Settings

Personal settings are stored per device (in the browser), not on the server: graph
settings, keyboard shortcuts, display language, vim mode, and the prompt languages and
depth of 5 Whys and Link check.

To use the same settings on another device, **Export Settings…** saves them as a JSON
file and **Import Settings…** loads one (command palette, or the buttons at the bottom
of the graph settings). Importing replaces only the settings in the file and leaves the
rest. Shortcuts carry over between Windows and macOS (`Ctrl` becomes `Cmd` and back).
Invalid entries are skipped and listed.

## Sync between devices

There is one hub (a server on your own machine), and every device syncs with it **by
hand**, like pushing to and pulling from a git remote. Devices connect to the hub over
your private Tailscale network; there is no sign-in.

- The hub keeps **numbered versions** of the whole graph. Each version records which
  device pushed it and when, and has a hash that identifies its content exactly.
- **Push** (the title bar's button, or `Alt+U`) sends this device's copy to the hub as the newest version. **Pull** replaces
  this device's copy with the newest version.
- Editing changes only this device's copy. Nobody else sees it until you push, and
  nothing reaches you until you pull.
- Nothing is merged. Whoever pushes last makes the newest version; older versions stay
  in the hub's history.
- **Version history.** The Sync window lists the versions the hub keeps (who pushed
  each, when, how big). **Restore** puts an older one on this device; push afterwards
  to make it the newest version again. The version it replaced stays in the history too
  (the hub keeps only its newest versions, so the oldest one may drop out). This is how
  to undo a push that overwrote something.
- Pushing the same data twice (say, after the answer to a push got lost) doesn't make a
  new version or a conflict, and a device whose data is exactly the hub's newest version
  counts as up to date.
- Nothing is overwritten without asking:
  - Pushing when the hub has a version this device hasn't pulled asks first.
  - Pulling over changes that were never pushed asks first.
- The **title bar** shows where this device stands, with a coloured dot and a word:
  up to date, changes not pushed, a newer version on the hub, or offline. It checks the
  hub every minute and when the network comes back.
- The **Sync** window shows both sides side by side ("This device v3 ⇄ Server v4") and
  puts forward the button that fits: Push when only this device changed, Pull when only
  the hub did. When both changed it explains what each button would overwrite instead of
  picking one.
- When someone pushes and you start editing an older copy, you are warned once for
  that version, then left to work.
- Offline, everything works as usual; the title bar just says _Offline_.
- Closing the page with changes that were never pushed asks first.

A device connects once (_Sync…_ in the command palette, or _Sync_ in the title bar)
with the hub's address, which is filled in when the app was opened from the hub.
**Test** checks an address without saving anything. The level table for fields comes
from the hub, so EXP counts the same everywhere. Setting up the hub:
[INSTALL.md](INSTALL.md#the-hub).

## Phone

- **One view per tab.** On a phone-sized screen the bar along the bottom switches
  between whole-screen views: the **graph**, the **notes** (search and the list), the
  **fields** and their levels, the graph's **display settings** and the **Server** (the
  hub's address, where this device stands, and Pull), plus Tags and Review where you can
  edit. There is no sidebar squeezed above the graph. The bar floats just above the
  bottom edge and shows icons only; the current tab also shows its name.
- **Browser**: open the hub's address and add it to the home screen. It's the full app
  with that layout, with its own copy like any other device.
- **Android app**: keeps a **read-only copy** of the graph on the phone, pulled from the
  hub, so you can read notes and follow links without a network or the PC. It opens on
  the **Server** tab until it is connected; pull again there (or from the title bar) for
  a newer version. The title bar says when the hub has one, and when the phone is
  offline. Nothing can be created, changed or deleted on the phone, and it never pushes
  to the hub it is connected to.
- **Server not reached**: the app's Server tab asks whether Tailscale is on, with a
  button that opens it (or its Play Store page), and tries again by itself when you come
  back. Without any network it says that instead.
- **Moving to another server**: on the app's Server tab, _Send to another server_ sends
  the phone's copy to a new hub, even when the old one is gone. It asks first if that hub
  already has data. Only the copy goes, not the version history, and the phone stays
  connected to its current hub until you change the address.
- **Reading in the app**: a tap on a dot opens the note; its links are big rows showing
  the direction and the relation, a _Linked: N_ button under the title jumps to them,
  and _Back_ (the button, or the phone's own) returns to where you were. Editing tools such as 5 Whys and Link check are
  left out to keep it simple. You can import a graph settings file on the settings tab.

See [INSTALL.md](INSTALL.md#android-app).

## New versions of the app

When the hub serves a newer build of the app, a page that is open says so and offers to
reload. Nothing is reloaded by itself, so what you are writing stays.

## Files and export

In Chrome and Edge, from the command palette:

- **Save This Device's Copy to a File…** keeps the copy in a database file you pick
  (for example on another disk), written again after every change. Clearing the
  browser's data then loses nothing. After a restart, the browser asks once before it
  writes to the file again.
- **Open a Copy from a File…** makes such a file this device's copy.
- **Export Markdown…** writes one `.md` file per note into a folder you pick, with front
  matter (tags, properties, links as `[[wiki links]]`) and its 5 Whys sessions.
  Readable in Obsidian or any editor, without this app.

The app is open in one tab at a time: a second tab says so.

## Languages

The interface is in **English** and **Vietnamese** (command palette: _Change Display
Language_). It follows the browser's language until you pick one. The 5 Whys and Link
check prompts can be in either language, independently of the interface.

## How data is stored

- On each device: a SQLite database in the browser's private storage for this site (or
  in the Android app), plus the file on disk if you chose one. The app asks the browser
  to keep it rather than clear it when space runs low.
- On the hub: the versions devices pushed, in one SQLite file.
- Nothing is sent to outside services. The AI features only copy text to your clipboard
  for you to paste, and sync talks only to your hub.
- Records are never physically deleted: deletes are marked, and every change is
  timestamped.
