// The guide: the studio's plain words explanation of each build, by topic.
//
// Keyed by project id, so a topic written for one client's build can never be
// read through another's key. The guide is written from each project's canon and
// shown to Pen before a client's Claude can read a line of it. Until a project has
// topics, the guide tool says so and points the Claude at search, which answers
// from the work log.
//
// lib/connector/guide.test.mjs checks every topic: the four fields, a unique slug,
// a body of 120 to 350 words, no long dashes, and none of the banned words.

export type GuideTopic = {
  /** Short and stable, for asking by name ("checkout"). */
  slug: string;
  title: string;
  /** One sentence, shown in the list of topics. */
  summary: string;
  /** The topic itself, in everyday words. */
  body: string;
};

/** The Artinian family project on the Window: Artinian Gems and Artinian & Co. */
export const ARTINIAN_PROJECT = '3854dfbe-6107-4c9e-8688-e0f8c129ed40';

const ARTINIAN: readonly GuideTopic[] = [
  {
    slug: 'two-builds',
    title: 'The two builds, side by side',
    summary: 'The studio is building two sites for you: Artinian Gems for the trade and Artinian & Co. for retail shoppers.',
    body: `Artinian Gems is the wholesale side. It is one site with two faces. The staff desk is where your team runs memos, invoices, documents, customers and events. The trade side is where wholesale jewelers browse stones at their own price, ask for stones on memo, and make pages to show their own clients. It sits over an inventory of about 4,600 stones and finished pieces.

Artinian & Co. is the retail shop. It sells loose colored gemstones and edition made jewelry to the public, and has a members tier called the Roundtable. The shop took its new name in December 2026 and now lives at artinianco.com. Older weeks of the work log still carry the shop's earlier name; it is the same shop.

Both sites take their stock from Panorama, the office system, which stays the source of truth (see "Where the stock comes from").

The work log names each piece of work by company, Artinian Gems or Artinian & Co., so the hours and the reasons can be read for each build on its own.

The two builds also stand in different places. Artinian & Co. is a live shop that real buyers order from. The new Artinian Gems build runs on a working copy of the site, and the public address still shows the older site until going live is chosen. The topic "What is live and what is still being built" has the detail.`,
  },
  {
    slug: 'staff-desk',
    title: 'The staff desk at Artinian Gems',
    summary: 'Where your staff work each day: rooms for customers, events and inventory, plus memos, invoices and labels.',
    body: `The desk is the part of Artinian Gems that only staff can open. It is organized into rooms, and every room follows one format: the things you choose from sit on the left, and the main options sit beside them.

The Customers room lists every company and its people. A company opens on a calm card, and beside each person sit two boxes: whether they are an admin, and whether they have memo access. A duplicates finder groups records that look like the same company.

The Events room has two big tiles, In store events and Trunk show events. When a store asks for an event, a bell on the desk counts the requests that are waiting, so staff do not have to open Events to find out.

Inventory is where stones are searched, opened and edited. The stone search works on a phone and pages through long results. Cost is hidden from most staff logins. Print labels come straight from the desk, and label names fill in by themselves.

Memos and invoices are made and printed from the desk. A memo carries its Parcel Pro label details and can be sent on to Panorama with one press from its own page. A stone that is already out on another open memo cannot be put on a second one: the memo will not save. Invoices brought over from Panorama print with their lines, and their payments stay locked, because payments are recorded in Panorama.

The desk is being redesigned into one consistent system across every room, including a new Inventory room. Parts of that are built but not yet switched on, so what staff see today can trail what the newest log days describe.`,
  },
  {
    slug: 'trade-side',
    title: 'How a jeweler uses Artinian Gems',
    summary: 'Wholesale jewelers apply for a trade account, browse at their own price, ask for stones on memo and make pages for their clients.',
    body: `The trade side is for wholesale jewelers: close to 300 accounts at the studio's last count. A jeweler applies for a trade account on the site. Once approved, they sign in and see stones at their own trade price. The trade account pages are written in your own wording.

From there a jeweler searches the gems with dropdown filters for type, color, cut and more, with a count of results as they narrow. A stone opens in a slide-in panel with its details, each on its own labeled line, its price in one card, and its photo. A stone with no photo yet shows a plain tile instead. Recently viewed stones are kept in reach.

A jeweler can ask for stones on memo. While a stone is out on a memo it reads Reserved everywhere, not Sold. Stones held for any other reason are kept off the public shop, and the desk records why each one is held. Who at a store can see which memos is set by the memo access box beside each person on the desk. A clearer rule for company owners has been asked for and is not built yet.

A jeweler can also make a white label page, headed "Gems picked for you", to show chosen stones to their own client. It carries no Artinian name. Its look is being redesigned toward a magazine quality jewelry catalogue; those designs are staged and not on.

Stores that host events get their own toolkit pages, covered in "Events: in-store and trunk shows".`,
  },
  {
    slug: 'events',
    title: 'Events: in-store and trunk shows',
    summary: 'A store that hosts an event follows a four step toolkit, signs its agreement on the page, and uses graphics made with its own name and logo.',
    body: `Artinian Gems runs two kinds of event with its partner stores: in-store events and trunk shows. Each store that hosts one gets a toolkit page. Much of the wording on these pages, the training path, the invitation choices, the videos and the agreement terms, comes from your own recordings.

Both toolkits follow the same four steps, shown one at a time as the page's navigation, so a store always sees where it is. The first step is Start here. Choosing dates is a step, and the agreement has a step of its own. Phone scripts sit folded under their titles beside the checklist. Below the steps, the page keeps the sections that apply at any point: what to do during the event, samples from the gem shows, and questions.

A store fills in and signs its agreement on the page, and gets its own signed copy. A week timeline opens on the week the store chose. The toolkit's graphics carry the store's own name and logo, and a library holds design templates for print, social posts, email, and web and ads. A new host is met by a short band that starts with First, your store., then three steps.

At the time of writing, the four step layout is on for both toolkits on the working copy. An order form for printed graphics, billed on an invoice, is built and not yet on. A shared catalogue, where the store and your staff agree together on the stones being sent and that agreement then makes the memo, has been asked for and is being designed.`,
  },
  {
    slug: 'panorama',
    title: 'Where the stock comes from: Panorama',
    summary: 'Panorama, the office system, is the source of truth for stock on both sites, and each night its export updates them.',
    body: `Panorama is the office's own system for inventory and documents. Both builds take their stock from it, and Panorama wins on every field it carries. The standing rule is that Panorama stays the source of truth, and the imports keep running for a while even after the new Artinian Gems site goes live.

Each night the office's export is read and applied. On Artinian Gems the import brings over stones and documents such as invoices. If staff change a stone on the desk before the same change reaches Panorama, the desk keeps its edit through the nightly import until Panorama catches up. Each import keeps a record of the data it replaced, so a change can be traced. A document canceled in Panorama stays void on the site. Details Panorama has no column for are kept on the desk.

Changes can travel the other way too. The desk has an export that gathers inventory and customer changes to send back to the office system, and a memo can be exported to Panorama from its own page. The site never writes into Panorama by itself.

On Artinian & Co., a nightly run updates the shop's gemstones the same way, with guards: it never turns a sold stone back to unsold, never blanks a field, and keeps an undo record of every run. It raises an alert when the export is stale or a run does not finish.

When something looks wrong on either site, a good first question is whether Panorama says the same thing.`,
  },
  {
    slug: 'artinian-co',
    title: 'Artinian & Co., the retail shop',
    summary: 'The public shop at artinianco.com: rare natural gemstones first, custom jewelry designed with the buyer, and finished pieces ready to ship.',
    body: `Artinian & Co. is the retail shop at artinianco.com. Its home page leads with the words GEMSTONE FIRST, CUSTOM JEWELRY DESIGN and the line "Rare natural gemstones sourced ethically and cut by our expert hands". Two doors sit under it: See Our Gemstones, and Design Custom Piece, with the promise "We design it with you". A shopper can call, text or book a viewing from the same box, and a free consultation can be booked in one press.

Below that, the case of finished pieces ready to ship is grouped into estate and vintage rings, gold rings, gold earrings and pendants, and moss agate in silver. The whole collection is searchable: pick jewelry or gemstones, then narrow by type, color, cut or origin. A shopper who has chosen nothing lands on gemstones first.

The shop also carries buying guides and gemstone education pages, from reading a certificate to what unheated means.

Every form asks almost nothing. The contact form has four fields, and the custom design brief has seven fields with one required.

Most clients are served by phone, email and video call. San Diego locals can visit by arrangement, so the shop never claims a showroom, opening hours or a street address.

The Roundtable is the shop's members tier for the trade, behind its own sign in, with a panel that shows past Roundtable evenings.

How a shopper buys is covered in "How a shopper moves through Artinian & Co." and "Ring previews, Reserve for $50, and designing together".`,
  },
  {
    slug: 'shopping',
    title: 'How a shopper moves through Artinian & Co.',
    summary: 'Everything opens in place: a shopper narrows the case, opens a gemstone in a slide-in, and buys it, reserves it or starts a design.',
    body: `The shop replaces the usual page by page store with slide-in drawers. A shopper narrows the case by type, gemstone or color, and a gemstone opens in a slide-in on top of the page, with its photos, details and price. The bag, the account, contact, help and advanced search open in place the same way, so a shopper rarely leaves the page they are on. A link can open a chosen gemstone straight from the home page.

From a gemstone the main choices are to buy the gemstone alone, to reserve it for $50, or to design a piece around it, which opens the Start a design drawer. If a gemstone cannot go in the bag, the shop says why rather than failing quietly.

The checkout is headed Claim Your Gemstone, with the line "You're one step from making it yours." Express pay buttons show on product pages, and a monthly payment line shows the price spread over time. Card statements read ARTINIANCO. Faster shipping choices sit at checkout beside standard shipping.

Jewelry names read with the weight first and the shape last, so pieces that share a stone type can be told apart.

The Christmas offer is live at the time of writing: 30 percent off everything through December 26 with the code CHRISTMAS30, leading with finished jewelry ready to ship. The code is for buying outright; it does not carry into a reserved gemstone's quote.`,
  },
  {
    slug: 'rings-and-reserve',
    title: 'Ring previews, Reserve for $50, and designing together',
    summary: 'A shopper sees a gemstone in sample ring settings, can hold it for $50, and designs the piece with your team rather than buying a finished ring.',
    body: `For many gemstones the shop can show the stone in sample ring settings: a solitaire, a halo and a three stone ring, with new halo rings drawn in white gold and new three stone rings in rose gold to show the range of metals. A picture of the ring on a relaxed, resting hand sits in front of the sample, so a shopper can hover to see it.

These are previews, not products. The shop takes care never to suggest that a buyer is buying a finished ring: the labels say ring preview, and the wording explains that the piece is designed with the buyer. Buying from a preview buys the loose gemstone, and the making is a process the shop does with them.

Reserve for $50 holds a gemstone while a design is worked out. The rules are set: the $50 comes off the final price; a reserve with no word for seven days goes back on the shop and the $50 is refunded; and a buyer who paid for a gemstone in full and backs out before the making has started is refunded. Every loose gemstone is meant to get the same two buttons, Reserve for $50 and Buy the gemstone alone, even before its sample pictures exist.

Paying for a whole ring at checkout is built and switched off, waiting on confirmed prices and return terms.

The ring system and the reserve were installed on the live shop switched off in mid December, and are being turned on in steps as each part is checked. The newest work log days say which parts shoppers can use.`,
  },
  {
    slug: 'whats-live',
    title: 'What is live and what is still being built',
    summary: 'Artinian & Co. is a live shop; the new Artinian Gems runs on a working copy until going live; many finished pieces wait behind a switch.',
    body: `Much of the work is finished before anyone outside can see it. The studio installs a piece switched off, checks it by using it as a person would, and then turns it on. In the work log, words such as switched off, not yet on, behind a switch, staged, hidden, test copy or private preview all mean no customer can see or use that piece yet.

Artinian & Co. is live at artinianco.com and takes real orders. New work there often lands behind a switch first, then goes on. The home page's current headline and the Christmas offer are on for every visitor today.

Artinian Gems is different. The new build, with the desk, the trade side and the event toolkits, runs on a working copy of the site, where the studio and your team try it. The public address still serves the older site, with its own sign in and its own pages, until going live is chosen. On the working copy, mail is held so no store or customer gets a stray email, with one exception: password reset emails go out. Going live means lifting those holds for the new build. That is its own decision and has not been taken yet.

So "on" can mean two things for Artinian Gems: on for the public, which nothing in the new build is yet, or on for staff and stores on the working copy, which is how the log uses it. When it matters, ask which.

A part that is built but not yet on is still real work. It shows up in the log with its hours, and its state is named plainly.`,
  },
  {
    slug: 'data-and-access',
    title: 'Where your data lives and who can see it',
    summary: 'Stock lives in Panorama and on each site; prices, costs and private stones are shown only to the right sign in; this Window shows only your project.',
    body: `Stock and documents start in Panorama, the office system. Each site holds its own copy of the stock, plus its own accounts, orders and settings.

On Artinian Gems, trade prices are shown to approved jewelers who are signed in. Cost is hidden from most staff logins. A stone record that has not been marked public stays private, and stones held for reasons other than a memo are kept off the public shop. A guest is never treated as a member. On the desk, the boxes beside each person decide who is an admin and who has memo access.

On Artinian & Co., orders and payments go through the shop's own checkout, and the Roundtable members tier sits behind its own sign in. The shop's host takes a backup every hour and keeps them for up to 30 days. No inventory is deleted from the shop without a named list approved line by line.

Before any risky change to either site, the studio confirms a way back first. For Artinian Gems a fresh copy of the database is taken, and the restore from it has been rehearsed. For Artinian & Co. every build keeps the previous version ready to put back.

This Window is your view of the studio's work for you. It shows only your project, and the connector your Claude uses reads only what your Window shows you: the work log, your requests and this guide. It cannot change either site, and it cannot see any other client's work.`,
  },
  {
    slug: 'requests',
    title: 'How a request becomes work',
    summary: 'Say it in your own words; it lands on your Window under Requests, the studio takes it up, and the answer comes back with a link and a screenshot.',
    body: `You can ask for something at any time, in your own words. Your Claude can file it on your Window for you, once you agree to send it. There are four kinds: a request (something you want), a question (something the log could not answer), a problem (something that seems broken), and a recording (a longer thought kept whole). Your words are kept exactly as you said them, and your Claude adds a short note on what exists today and what seems missing.

A filing lands on your Window under Requests as Open, and the studio sees it in its own list. From there it moves to In hand, then Done, or to Not doing. When it is answered, the answer can carry a link to the thing and a screenshot of it. On a later visit your Claude can tell you which of your requests were answered.

Recordings have shaped a lot of the work. The event pages carry wording from your recordings, and later rounds of recorded requests became automatic label names, an updated events room and changes to the in-store toolkit.

In the work log, work done because you asked carries the reason "At your request", and its why line says what you asked for. Trade account pages, the trunk show hosting page, the gem entry form, the vendor list and the find feature were all built this way.

Before a piece of work is switched on, the studio uses it as a person would, on a phone and on a laptop. A request is only marked Done once the result can be seen working.`,
  },
  {
    slug: 'work-log-words',
    title: 'Words you will meet in the work log',
    summary: 'What the parts of an entry mean, and what each reason says about why the work was done.',
    body: `Each day in the work log is made of entries. An entry names the company (Artinian Gems or Artinian & Co.), a short title, a one line summary, a few items, the hours, where it was done (Office or Remote), a reason, and a why line. The week's totals give hours by company, by Office and Remote, and by reason.

The reasons mean this:

At your request: you asked for it. The why line says what you asked.

Quality assurance: fixing something that was wrong. When the why line says "a fault of ours", the studio is fixing its own mistake.

Conversion readiness: making it easier for a shopper or a jeweler to say yes, from clearer cards to a faster checkout.

Launch readiness: work a site needs before a part can be switched on or the site can go live.

Data integrity: making the stock, prices and records true, often around the Panorama import.

Operational efficiency: saving your staff time on the desk.

Compliance and search standards: accessibility, page speed and what search engines read.

Foundation for something: groundwork for a larger piece that does not show on its own yet, or a review that set the direction for the next round.

A few more words: a memo sends stones out to a store, and a stone on a memo reads Reserved. A slide-in is a panel that opens over the page. Switched off, not yet on and staged mean built but not seen by customers. Older weeks name the retail shop by its earlier name; it is Artinian & Co.`,
  },
];

export const GUIDE: Record<string, readonly GuideTopic[]> = {
  [ARTINIAN_PROJECT]: ARTINIAN,
};

export function topicsFor(projectId: string): readonly GuideTopic[] {
  return Object.prototype.hasOwnProperty.call(GUIDE, projectId) ? GUIDE[projectId] : [];
}
