---
updated: 2026-12-01
---

# Build a diagram without code

You will end with a client, an API and a database, connected, and a use
case you can play, without typing Proschi. The
[editor](https://proschi.app/app/) writes the text for you.

```proschi
shopper "Shopper" [Actor]
orders_api "Orders API" [REST API]
shopper -> orders_api : HTTP
postgresql "PostgreSQL" [PostgreSQL]
orders_api -> postgresql : SQL

usecase "Place order" {
  shopper -> orders_api : POST /orders
  orders_api -> postgresql : INSERT order
  orders_api --> shopper : 201
}
```

> **Try it:** press **Open in editor**, click **Orders API**, press **A**,
> type `redis` and press **Enter**. A Redis box appears, connected from
> Orders API with the label `RESP`.

## 1. Pick Visual or Code

The **Code | Visual** switch in the header, or **Ctrl+\\** (**⌘\\** on a
Mac), changes the mode. A first visit opens in Visual. Practice and the
mock interview use the same switch.

- **Visual** gives the page to the canvas, with a rail of two tabs:
  **Components** and **Selection** (on a phone, a sheet under the canvas).
  **View code** shows the text, read-only.
- **Code** puts the text editor beside the diagram. The diagram only looks:
  select, pan, zoom and play, but edit in the text.

Switching keeps your place. A component selected on the canvas puts the
code's cursor on its line, and the line the cursor is on selects its
component on the canvas.

## 2. Add components

On an empty canvas, a starter such as **Client → API → Database** adds three
connected components in one click. After that, open **Add component** (top
left) for the **Components** tab:

- Click a component to add it. With a component selected, the new one is
  connected from it.
- Type in the search and press **Enter** to add the first match.
- Drag one onto the canvas to place it.
- Hover a component and click its **+**, or let go of a new connection on
  empty canvas. A small picker adds the next component, connected.
- Right-click the empty canvas and pick **Add component here…** to place
  it at that spot.
- Press **A** and type what you want, such as `redis`. **Enter** adds the
  top match.

A new component starts with its name ready to type. Double-click it or
press **F2** to rename it later. While the id is still the generated one
(`rest_api`, `postgresql2`), it follows the name: "Orders API" makes it
`orders_api` everywhere. An id you typed never changes.

## 3. Connect two components

Drag from the dot under one component and drop anywhere on the other. The
connection is labelled with the protocol of the type it reaches: `SQL` for
PostgreSQL, `RESP` for Redis, `HTTP` for a REST API. A type without a
protocol, such as a message queue, gets a bare arrow.

From the keyboard, select a component, press **C** and pick the other one.
Right-click a component for **Connect to…**, or several selected for
**Connect all to…**. Right-click a connection to edit its label, reverse
it, or insert a component in the middle of it.

## 4. Change a type and its settings

Select a component and the **Selection** tab shows its settings: name,
type, replicas, owner, description and [capacity](HLD.md#capacity). Click
the **Type** field, or press **T**, for a type picker that lists the
design's own [types](TYPES.md) first, under "In this design", then the
catalog. Start typing straight after **T**: the top row is the best match,
and **Enter** takes it.

The type card below lists its protocol, the operations it **Reads**,
**Writes** and **Passes on**, and the statuses it **Answers** with: the
words a step to it can use.

### Select several, and right-click for more

Shift-click or Ctrl-click (**⌘**-click) adds a component to the selection,
**Shift** and a drag on the empty canvas selects with a box, and **Ctrl+A**
(**⌘A**) selects every component. The **Selection** tab then lists what is
selected, with the actions for all of it.

Right-click anything on the canvas for its menu: a component, a
connection, several selected, or the empty canvas. On a touch screen,
press and hold. **Shift+F10** opens it from the keyboard, the arrow keys go
through it, and **Escape** or a click away closes it.

Copy, paste, duplicate and delete work on the whole selection, connections
included. A component a use case still uses stays when you delete, and so
does the connection its steps go along; a message says why. A message
about an edit, such as a delete, has an **Undo** button, and the view stays
where it was through the edit and its undo.

## 5. Build a use case

The **Architecture | Flows** switch above the canvas, or **F**, turns the
canvas into the Flows view, and back. It draws the chosen
[use case](USE-CASES.md) as a sequence diagram: a lane per component and a
numbered arrow per step. The lanes fit the width, and only a diagram too
wide for it scrolls sideways; before it does, a lane no step in sight uses
folds to a thin icon, which a click shows again. A set of
[scenarios](SCENARIOS.md) is a frame where the flow branches, with a tab for
each scenario: the chosen one's steps show in the frame, between the steps
they all share. The bar names the scenarios shown. The view is remembered,
and the canvas keeps its zoom while you are away.

A small map of the architecture floats in the corner. It lights up the
selected step's components and the connection it travels, and draws a
dashed line where there is none. Collapse it, or press **M**, to keep it out
of the way.

1. Pick a use case in the editor's header. The Flows bar shows its name:
   click it to rename it. Its **⋯** menu adds a new use case or deletes
   this one. (In practice and the interview, the bar has its own picker.)
   With no use case yet, the view asks you to **Name the first use case**.
2. Click **Add step** under the last arrow, or press **N**. A dashed arrow
   starts where the last step ended. An empty use case starts it at the
   user, with every component shown as a dashed lane.
3. Click the component it goes to: its lane, its header or the map. Clicking
   the start's own lane starts over, so you can pick a different start.
4. Type the label on the arrow, or pick an operation from the list. The kind
   (**Request**, **Response**, **Message** or **Fails**) sits under it.
5. Press **Enter** to add the step. The next arrow starts where this one
   went, so you can chain a whole flow. **Escape** or a click away stops,
   and leaves the last step added selected. With a label typed, they add
   that step first, so nothing you typed is lost.

While a request waits for its answer, a **Reply to …** button under the
arrow (or **R**, or **Enter**) adds the answer back. Warnings show before
you add the step. A scenario frame's **Add step** row adds to the scenario
it shows.

A step between two components that aren't connected yet adds the
connection to the architecture too. A note says so while you draw it, and a
message in the Flows bar says so after, with **Undo**.

**+ Lane**, after the last lane's header, adds a lane for a component the
flow doesn't use yet. A new arrow, or the end of a selected one, can then go
there. Its last choice, **New component…**, goes back to the architecture.

The operations come from the target's type: PostgreSQL offers `SELECT` and
`INSERT`, a REST API its HTTP methods, a response its statuses. **Headers,
payload and fan-out** adds headers from the type, a payload, calls per
request and payload size. Headers need an HTTP method and path first, and a
response takes only a payload. If the type lists no operations, **Give …
operations of its own** writes a [type](TYPES.md#declare-a-type) from the
steps you used, so the next ones are checked.

To add a step in the middle, hover the diagram and click a **+** between
two arrows, or drag from one lifeline to another. The same dashed arrow
starts there, from where the step before it ended, or with both ends when
you dragged.

Click an arrow to select it, and a small toolbar shows under it. The arrows
below move down to make room, so nothing is covered. Every change is written
at once, with no Save:

- **Request**, **Response**, **Message** and **Fails** change its kind.
- Double-click the arrow, press **Enter** or click the pencil to edit its
  label in place, with the type's operations listed as you type. **Enter**
  or a click away applies it. **Escape** closes the list first, then keeps
  the old label.
- Drag either end of the arrow to another lane to change where the step
  starts or goes, or press **X** to swap them. A step can't go from a
  component to itself. A request's replies follow it, so they still answer
  it.
- **Add reply** answers a selected request right after it. The arrow
  buttons, or **Alt+↑** and **Alt+↓** (**⌥** on a Mac), move it, and the
  bin or **Delete** removes it, with its replies.
- Drag an arrow up or down by its middle to move it anywhere: a pink line
  shows where it lands, into a frame too. **Escape** cancels the drag.
- The sliders button, or **D**, opens **Headers, payload and fan-out** in
  a card under the arrow.

A response answers the latest request or message before it between the same
two components that has no answer yet. When a move, a kind change or new
ends make a response answer another step, or none, the Flows bar says so,
with **Undo**. A step with a problem has a **!** on its arrow; hover it to
read the problem.

Shift-click or Ctrl-click (**⌘**-click) to select several steps. **Run at
the same time**, or **Ctrl+G** (**⌘G**), puts them in a
[parallel block](SCENARIOS.md#parallel-steps). With one step selected, the
toolbar's parallel button and **Ctrl+G** run it with the next step.
They must follow each other in one flow or scenario, or the view says why.
A block's **Ungroup** runs its steps one after another again, and its **Add
alongside** row adds one more step to it.

A scenario frame's tabs are edited in place:

- Click a tab to show its steps. **[** and **]** show the scenario before or
  after the selected step's.
- **+** names a new scenario on its own tab, with the problem's scenarios
  offered under it. **Enter** or a click away adds it and **Escape**
  cancels.
- Double-click a tab, or press **F2** on it, to rename it the same way.
- The **⋯** menu by the chosen tab renames or deletes it.

With no scenario yet, **Add scenario** in the bar starts the first one, in
an empty frame at the end of the flow.

Every change edits the text. **Ctrl+Z** (**⌘Z**) undoes it in Visual mode,
and Code mode has it in the code editor's history too. In Flows, an undo
selects again the steps it brings back. A change with a side effect, such
as a delete or a new connection, also shows a short message in the Flows
bar with its own **Undo**.

The scenario the view shows is the one **Play** plays: pick a branch on a
frame and the scenarios row over the canvas picks the same, and a scenario
played there shows its branches on the frames.

### On a phone

The same **Architecture | Flows** switch shows Flows as a page of its own.
The steps are the page, numbered as they run, and the page is the one
thing that scrolls:

- A set of scenarios is a dashed group, with a chip for each scenario. Tap
  a chip to show its steps, **+** to name a new one, and its **⋯** to add a
  step to it, rename it or delete it. With no scenario yet, **Add scenario**
  under the use case's name starts one at the end.
- A parallel block is a group of its own, with **Ungroup**.
- Tap a step to edit it in a sheet over the bottom of the page: its **From**
  and **To**, its kind, its operation (the type's list as you type) and
  **Headers, payload and fan-out**. Each change is written at once: a tap
  for the ends and the kind, leaving the field or **Enter** for the
  operation. **Show on the architecture** switches back with the step's
  components selected, and **Done** puts the sheet away.
- A step's **⋯** moves it up or down, inserts a step before it, replies to
  a request, runs it at the same time as the next step, or deletes it.
- **Add step**, the last row, opens the same sheet for a new step, starting
  where the last one ended. Choose where it goes, type the operation and
  tap **Add step**: the sheet stays for the next one until **Done**.
- The **Undo** and **Redo** buttons in the bar take back any change.

## 6. Work from the keyboard

Click the canvas first. **?** lists every shortcut.

On the canvas:

| Key | What it does |
|---|---|
| **A** or **Ctrl+K** (**⌘K**) | The command bar: type plain words, like `redis` or `rename`, and **Enter** adds the component or runs the action. |
| **/** or **Ctrl+F** (**⌘F**) | Find a component. |
| **Tab**, **Shift+Tab** | Select the next or previous component. |
| **C** | Add a component connected from the selected one. |
| **F2** | Rename the selected component. |
| **T** | Change its type. |
| **+**, **-** | More or fewer replicas. |
| **R** | Lay out again, when you have dragged components into place. |
| **Ctrl+C**, **Ctrl+V** (**⌘C**, **⌘V**) | Copy the selected components and the connections between them, and paste them. |
| **Ctrl+D** (**⌘D**) | Duplicate the selection. |
| **Ctrl+A** (**⌘A**) | Select every component. |
| **Shift+F10** or the menu key | Open the right-click menu for the selection, or for the canvas. |
| **Delete** or **Backspace** | Delete the selection. |
| **Ctrl+Z** (**⌘Z**) | Undo. **Ctrl+Shift+Z** or **Ctrl+Y** (**⌘⇧Z**) redoes. |
| **F** | Switch between the architecture and Flows. |
| **Escape** | Close what is open, then clear the selection. |

In the Flows view:

| Key | What it does |
|---|---|
| **N** | Add a step at the end, or after the selected step. **Shift+N** adds one before it. |
| **←**, **→**, **Enter** | While adding: aim at a lane, then take it (or the reply offered). |
| **R** | While adding: take the reply offered. |
| **Enter** | While adding, in its label: add the step and start the next from where it went. **Escape** stops, adding the step if its label is typed. |
| **↑**, **↓**, **Home**, **End** | Select the previous or next step, or the first or last. With none selected, the step in focus. |
| **Shift+↑**, **Shift+↓**, **Shift**-click | Select the steps from the first selected to this one. |
| **Ctrl**-click (**⌘**-click) | Add a step to the selection, or take it out. |
| **Enter** or a double click | Edit the selected step's label on its arrow. **Enter** applies and **Escape** keeps the old one. |
| **1** to **4** | Make it a request, a response, a message or a failed call. |
| **R** | Add the reply to the selected request. |
| **D** | Open or close its headers, payload and fan-out. |
| **X** | Swap where the step starts and where it goes. |
| **Alt+←**, **Alt+→** (**⌥**) | Move where it goes a lane over; with **Shift**, where it starts. |
| **Alt+↑**, **Alt+↓** (**⌥**) | Move the selected step up or down. |
| **Delete** or **Backspace** | Delete the selected steps, and a request's replies with it. |
| **Ctrl+G** (**⌘G**) | Run the selected steps at the same time, or the selected step with the next. **Ctrl+Shift+G** ungroups its block. |
| **[**, **]** | Show the scenario before or after the selected step's, in its frame. |
| **Tab** | Go to the step's toolbar; the arrow keys go along it and **Escape** goes back. |
| **M** | Show or collapse the architecture map. |
| **Escape** | Close what is open, one thing at a time: a list, a label, a new step, the details card, then the selection. |
| **Ctrl+Z** (**⌘Z**) | Undo the last change, with its steps selected again. **Ctrl+Shift+Z** redoes. |

## 7. Ask the AI in Visual mode

The Design partner, and the Interview coach on the interview prep stages,
follow the mode. In Visual they talk in components and steps, show no code
unless you ask, and show each change as a diagram preview to accept. In
Code they show the code change.

## Go further

- [Editing on the canvas](STYLING.md#editing-on-the-canvas): what each
  edit writes.
- [Use cases](USE-CASES.md): the steps as text.
- [Component types](TYPES.md): operations, statuses and headers.
- [Quickstart](QUICKSTART.md): a first diagram in code.
