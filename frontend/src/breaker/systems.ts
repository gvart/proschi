/**
 * The designs of the "What breaks first?" page (/break/): small, plausible
 * systems, each with a different first limit. Written for this page, so they
 * give away no practice problem's reference solution.
 */
export interface BreakSystem {
  id: string;
  name: string;
  source: string;
}

const ticketSale = `title "Concert ticket sale"

fans     "Fans"        [Actor]
lb       "Entry"       [AWS Load Balancer]
api      "Ticket API"  [REST API]   x6
seats    "Seat holds"  [Redis]
orders   "Orders DB"   [PostgreSQL] x2
payments "Payments"    [Stripe]

fans -> lb       : HTTPS
lb   -> api      : HTTP
api  -> seats    : hold a seat
api  -> orders   : SQL
api  -> payments : charge

usecase "See seats" {
  fans  -> lb    : GET /shows/42/seats
  lb    -> api   : GET /shows/42/seats
  api   -> seats : GET seats:42
  seats --> api  : 18 free
  api   --> lb   : 200
  lb    --> fans : 200
}

usecase "Buy a ticket" {
  fans     -> lb       : POST /orders
  lb       -> api      : POST /orders
  api      -> seats    : SET hold:A12
  seats    --> api     : held
  api      -> payments : POST /charges
  payments --> api     : 200
  api      -> orders   : INSERT order
  orders   --> api     : 1 row
  api      --> lb      : 201
  lb       --> fans    : 201
}

traffic {
  "See seats"    800 rps
  "Buy a ticket" 200 rps
}
`;

const chat = `title "Group chat"

phones   "Phones"        [Actor]
gateway  "Live gateway"  [WebSocket] x10
chat     "Chat service"  [REST API]  x12
messages "Messages"      [PostgreSQL] x2
events   "Message events" [Kafka]    x3
push     "Push sender"   [Worker]    x8

phones  -> gateway  : WebSocket
gateway -> chat     : HTTP
chat    -> messages : SQL
chat    -> events   : publish
events  -> push     : consume

usecase "Send a message" {
  phones  -> gateway  : POST /messages
  gateway -> chat     : POST /messages
  chat    -> messages : INSERT message
  messages --> chat   : 1 row
  chat   ->> events   : PUBLISH MessageSent
  events ->> push     : CONSUME MessageSent
  chat    --> gateway : 201
  gateway --> phones  : 201
}

usecase "Open a chat" {
  phones  -> gateway  : GET /chats/7
  gateway -> chat     : GET /chats/7
  chat    -> messages : SELECT last 50 messages
  messages --> chat   : 50 rows
  chat    --> gateway : 200
  gateway --> phones  : 200
}

traffic {
  "Send a message" 400 rps
  "Open a chat"    600 rps
}
`;

const photoFeed = `title "Photo feed"

people "People"       [Actor]
cdn    "Photo CDN"    [CDN]
api    "Feed API"     [REST API]  x12
cache  "Feed cache"   [Redis]
db     "Posts DB"     [PostgreSQL] x3
photos "Photo store"  [AWS S3]

people -> cdn   : photos
people -> api   : HTTPS
cdn    -> photos : on a miss
api    -> cache : GET feed
api    -> db    : SQL

usecase "Scroll the feed" {
  people -> api : GET /feed
  api -> cache  : GET feed:ada
  alt "Cached" {
    cache --> api    : 20 posts
    api   --> people : 200
  } alt "Not cached" {
    cache --> api    : nil
    api   -> db      : x20 SELECT newest posts of a friend
    db    --> api    : 20 rows
    api   --> people : 200
  }
}

usecase "Post a photo" {
  people -> api   : POST /posts
  api    -> db    : INSERT post
  db     --> api  : 1 row
  api   ->> cache : DEL feed:ada
  api    --> people : 201
}

traffic {
  "Scroll the feed" 950 rps mix "Cached" 80%, "Not cached" 20%
  "Post a photo"    50 rps
}
`;

const urlShortener = `title "Link shortener"

visitors "Visitors"  [Actor]
api      "Links API" [REST API]   x2
db       "Links DB"  [PostgreSQL]

visitors -> api : HTTPS
api      -> db  : SQL

usecase "Follow a link" {
  visitors -> api      : GET /abc123
  api      -> db       : SELECT target WHERE code = 'abc123'
  db       --> api     : 1 row
  api      --> visitors : 301
}

usecase "Shorten a link" {
  visitors -> api      : POST /links
  api      -> db       : INSERT link
  db       --> api     : 1 row
  api      --> visitors : 201
}

traffic {
  "Follow a link"  990 rps
  "Shorten a link" 10 rps
}
`;

export const SYSTEMS: readonly BreakSystem[] = [
  { id: 'ticket-sale', name: 'Concert ticket sale', source: ticketSale },
  { id: 'group-chat', name: 'Group chat', source: chat },
  { id: 'photo-feed', name: 'Photo feed', source: photoFeed },
  { id: 'link-shortener', name: 'Link shortener', source: urlShortener },
];
