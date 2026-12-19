(() => {
  /* One instance per document. The shell serves this script once, but a page can
     genuinely end up with a second copy — an injected sheet in a verification
     harness, an extension, a hot reload that re-runs the tag — and two copies of
     this enhancement fight over one nav: each keeps its own open-folder state,
     so each shuts the card the other just opened and no interaction survives.
     The flag makes the second copy a no-op instead of a rival. */
  if (globalThis.__DIVA_SIDEBAR_CORE__ === true) return
  globalThis.__DIVA_SIDEBAR_CORE__ = true

  /* The two VIVY groups in the sidebar's global-panel list: `VIVY心核` holds the
     product panels, `VIVY工具` the utility ones (上下文洞察 / 个人助手 / 技能与连接器 today).

     The shell has no concept of a panel group — `sidebar.panellist` hands over a
     flat, order-sorted list and the slot contract carries no group field — so
     this is a DOM enhancement of the nav React already owns: one header button
     of our own per group, inserted before that group's first member, a marker
     class and a `data-diva-group` attribute on the members, and one data
     attribute per group on the nav that lets the stylesheet answer "wide or
     rail" and "open or shut". Every write is compared first, so the observers
     below can re-run on any mutation without feeding themselves.

     Membership is read off the rows themselves on every pass, never off a
     remembered list: which panels are installed and pinned moves, and the groups
     have to follow without a count to update. A panel that declares its group on
     its own icon is believed first — it knows where it belongs and this script
     only guesses; the two resident launchers are then recognised by their
     structure, which is what keeps them resident when the interface language
     changes the words; and only the rows with neither fall back to the
     allow-lists by accessible name. The row's place in the list settles what is
     left: `工具` is a contiguous suffix, so a panel whose `order` sorts it behind
     the tools joins the tools block instead of stranding a row of its own
     between the groups.

     The two layouts ask a header two different questions. Wide, it is an
     accordion: it shuts its members and the preference is stored. In the rail
     there is nothing to shut — a caption has no room, and eleven bare glyphs in
     a column is exactly the mess the groups exist to stop — so the header
     becomes a folder that hands its members to one card beside the column. A
     member picked there is the shell's own row button, clicked, so selection,
     active state and the panel slot all stay React's; the card never becomes
     state of its own.

     The one exception to "touch nothing React made" is the resident row the
     shell files *after* the groups. Panel rows are sorted by a per-plugin
     `order`, and several plugins ship the same one: SurfCore, Superagent and
     自动化任务 all register at 10, so the later registration (自动化任务) renders
     below the first two, and the first header — inserted before the first
     member — would cut it off from 插件, the row it belongs beside. A resident
     row found behind that header is therefore moved back in front of it. That
     insert is idempotent: once the row precedes the header the test fails and
     nothing moves, and the nav observer settles after the one extra pass. */
  const NAV = 'nav[class*="panelList"]'
  const HEAD = "[data-diva-head]"
  const ROW = "diva-core-row"
  /* A product name, not a UI string: the labels stay Chinese in either interface
     language, the same way the wordmark does. The stored state is per group, and
     `心核` keeps the key it has always written: the group id became `heart` on
     2026-12-11, when it stopped being the catch-all and got its own allow-list,
     but a stored key is a fact about the reader's session — renaming it would
     reopen a group they had shut. */
  const GROUPS = [
    { id: "heart", label: "VIVY心核", state: "data-diva-heart", key: "dsh.vivy.sidebar.core.v1", glyph: "heart" },
    { id: "tools", label: "VIVY工具", state: "data-diva-tools", key: "dsh.vivy.sidebar.tools.v1", glyph: "wrench" },
  ]
  /* The rows that keep their own place in the list: the resident plugin and
     automation panels, the daily page, and the More launcher — which is a
     panel row too, and would otherwise be pulled into a group by being neither
     of the first two. `日常` (dsh-daily) rides at order -5, so it lands above
     插件; folding it into a group would move it below the resident rows it is
     meant to sit in front of, and shut it whenever that group shuts.
     Since the launcher and the fixed plugins row are recognised by structure,
     this list is only the fallback for the rows with no structural mark; `日常`
     and `自动化任务` are exactly those. The eight interface languages still make
     the labels here incomplete, which is why the structure is read first.
     2026-11-29：`相遇` (dsh-live2d) 已随 stage-app 一起下架（舞台迁往 PENS），
     这个白名单不再需要它——留着只会让一个永远空的分组继续占位。 */
  const KEEP = /^(插件|plugins|自动化任务|automation( tasks)?|日常|更多|more)$/i
  /* Of those, the launcher closes the list: it belongs after the groups, so it is
     never pulled in front of a header — under any label. */
  const TAIL = /^(更多|more)$/i
  /* A row can declare its own group on any element inside it, in practice its
     icon: `<svg data-vivy-group="tools">`. This is the highest-priority source,
     because the plugin that ships the row knows where it belongs while this
     script is matching translations. Only the two group ids are accepted; a
     declaration naming a group that does not exist is ignored like a typo. */
  const DECL = "[data-vivy-group]"
  const GROUP_IDS = new Set(GROUPS.map((group) => group.id))
  /* `VIVY心核` by accessible name — an explicit list since 2026-12-11. It used to
     be the catch-all ("everything that is not a tool"), which meant a panel
     nobody had claimed was absorbed into a group and then folded with it. Now
     both groups are opt-in and an unlisted row is left wild: no header, no fold,
     no move — the owner's instruction was "让所有的新行全部野生".
     These labels are load-bearing: rename a panel without updating this list and
     it silently becomes wild. `SurfCore` and `Superagent` are fixed product
     names; `surfchannel` is the 汐频道 panel's own label. */
  const HEART = /^(SurfCore|Superagent|记忆卡片|记忆宫殿|人格|进化|我看到了|surfchannel)$/i
  /* The rows of `VIVY工具`, by accessible name — the panel label localises, so
     both interface languages are named. `上下文洞察` stays a tool (a usage view),
     not a character-facing product panel; `个人助手` and `技能与连接器` came in with
     the upstream assistant/connectors bundles and belong with them.

     `MSP` (dsh-msp's network console) is here because it *is* a tool; it also
     registers at `order: 40`, behind every other tool. On 2026-12-03 the row's
     place and the allow-list disagreed: shutting `VIVY工具` left MSP standing
     alone under the header as if it were a tool that had escaped the fold, and
     shutting `VIVY心核` then made that lone row vanish while the tools beside it
     stayed open. Naming it fixes which group owns it; the placement pass keeps
     the block contiguous, so a declared row ordered anywhere still joins it.

     `小组件` used to be here. It was removed on 2026-11-29: the owner decided the
     widget board is not a DIVA built-in after all — it is going to land through
     PENS instead. Its label is deliberately **not** left in the allow-list: an
     allow-list entry for a panel that no longer exists is an invitation for
     someone to wire it back without revisiting that decision. */
  const TOOL = /^(上下文洞察|context insights|个人助手|assistant( assistant)?|技能与连接器|skills\s*&\s*connectors|connectors|MSP)$/i
  /* Developer mode off hides the panels that show project work or autonomous
     development. The state mirror lives on <html data-diva-developer-mode>;
     an absent attribute is the companion default (off). */
  const DEV_HIDDEN = /^(Superagent|进化|Evolution|自动化任务|Automation tasks)$/i
  /* Wide is 228px of nav, the rail is 36px. The nav's own box is what gets
     measured because a member row of a shut group is display:none, and a
     display:none row measures 0px — which reads exactly like the rail. */
  const RAIL_MAX_WIDTH = 80
  /* The rail's answer to a caption: one card, appended to <body> because the
     sidebar column clips its own overflow and every ancestor of the nav is a
     clipping box. Fixed positioning against the folder's own box is what keeps
     it beside the rail without measuring the column. */
  const POP_ID = "diva-group-pop"
  const POP_GAP = 6
  const POP_EDGE = 8
  /* Element.DOCUMENT_POSITION_FOLLOWING, spelled out: the constant is on `Node`,
     which a hardened profile could shadow, and the number is frozen by the DOM
     standard. */
  const FOLLOWING = 4

  const read = (group) => {
    try {
      return localStorage.getItem(group.key) === "collapsed" ? "collapsed" : "expanded"
    } catch {
      return "expanded"
    }
  }

  const write = (group, value) => {
    try {
      localStorage.setItem(group.key, value)
    } catch {
      /* A profile that refuses storage still gets working groups for the
         session; they just start open every time. */
    }
  }

  const groupById = (id) => GROUPS.find((group) => group.id === id)

  /* The shell's own rows, in the order it renders them. Since DSH 0.2.2 every
     panel is a `panelEntry` wrapper — the row button plus its unpin button —
     instead of the bare row button earlier builds rendered, and More sits in the
     Menu's own anchor span. So a row is a direct child of the nav that either is
     a panel row or contains one, and the accessible name is read off that row
     button: the wrapper holds a second, unrelated `aria-label` on the unpin
     control, which would otherwise name the row "取消固定 插件". A header is a
     button as well, matches neither test, and is never listed here. */
  const rowButtonOf = (el) =>
    el.className.includes("panelRow") ? el : el.querySelector('[class*="panelRow"]')

  const rowsOf = (nav) => [...nav.children].filter((el) => rowButtonOf(el) !== null)

  const nameOf = (row) => (rowButtonOf(row)?.getAttribute("aria-label") || "").trim()

  const developerModeOff = () => false
  const hiddenByDeveloperMode = (row) => developerModeOff() && DEV_HIDDEN.test(nameOf(row))

  /* Two rows in the wide list can be told apart without reading a word of their
     label, which is what the eight interface languages need. The launcher is the
     panel-row button that opens a menu (`PanelMoreMenu` renders it with
     `aria-haspopup="menu"`), and the fixed plugins row is the one panel the shell
     never offers to unpin (`canUnpin={id !== FIXED_PANEL_ID}`), so its wrapper
     holds no unpin control. The missing-unpin rule needs a row that *does* hold
     one to compare against: the rail renders no unpin controls at all, so every
     rail row would otherwise look like the fixed panel. */
  const unpinOf = (row) => row.querySelector('[class*="panelUnpin"]')
  const moreOf = (row) => rowButtonOf(row)?.getAttribute("aria-haspopup") === "menu"
  const declaredOf = (row) => {
    const node = row.querySelector(DECL)
    const id = node === null ? null : node.getAttribute("data-vivy-group")
    return GROUP_IDS.has(id) ? id : null
  }

  /* Resident: keeps its own place in the list, above the groups. The label is the
     last resort and only knows the two languages it was written in; `日常` and
     `自动化任务` have no other mark, so they still depend on it. */
  const residentOf = (row, structural) =>
    KEEP.test(nameOf(row)) || moreOf(row) || (structural && unpinOf(row) === null)

  /* The launcher closes the list, resident or not — a `Más` row is the same row
     as `更多` and must not be moved in front of a header by the stray-row pass. */
  const tailOf = (row) => TAIL.test(nameOf(row)) || moreOf(row)

  /* A hosted third-party row gets the group declaration its plugin cannot write:
     that plugin does not know the two groups exist. Keyed by the icon class the
     row draws — `IM机器人` (dsh-im) is the one we host today, and its `order: 10`
     says nothing about a group. The class is the key, not the label: the label
     localises (`IM机器人` / `IM bots` / a Russian pack) and the class does not. If
     the plugin renames its icon this table stops matching and the row falls back
     to 心核 — a wrong group, never a broken block. */
  const MARKS = [["dim-sidebarIcon", "tools"]]

  /* Declares, does not place: where a row goes is the member list's order in
     `sync`, which reads this declaration like any plugin's own. */
  const announce = (rows) => {
    for (const row of rows) {
      for (const [mark, group] of MARKS) {
        const glyph = row.querySelector(`svg.${mark}`)
        if (glyph !== null && glyph.getAttribute("data-vivy-group") !== group) {
          glyph.setAttribute("data-vivy-group", group)
        }
      }
    }
  }

  const membersOf = (rows, structural) => {
    const members = rows.filter((row) => !residentOf(row, structural))
    /* Nothing recognised as resident and no unpin control to read: the interface
       language is not one this script was written against and the layout offers
       no structure either. The plugins launcher is the fixed first entry, so
       treat the first row as resident rather than fold it into a group. */
    if (members.length === rows.length && rows.length > 1) return members.slice(1)
    return members
  }

  /* Declaration first, then a group's own allow-list. A row that is neither is
     `null` — wild: it keeps the place the shell gave it, gets no header, and no
     fold owns it. `VIVY心核` used to absorb everything unnamed; since 2026-12-11
     both groups are opt-in, so a panel nobody claimed stays out of both. */
  const baseGroupOf = (row) => {
    const declared = declaredOf(row)
    if (declared !== null) return declared
    const name = nameOf(row)
    if (TOOL.test(name)) return "tools"
    if (HEART.test(name)) return "heart"
    return null
  }

  const SVG_NS = "http://www.w3.org/2000/svg"

  /* One 16px glyph: the shell draws its panel icons at that size in the wide
     layout, and a header is a panel row, so it lines up with them. `viewBox`
     is the coordinate space the path data was drawn in; the box on screen is
     always the 16px the stylesheet gives these classes. */
  const icon = (className, paths, width, viewBox = "0 0 16 16") => {
    const svg = document.createElementNS(SVG_NS, "svg")
    svg.setAttribute("class", className)
    svg.setAttribute("viewBox", viewBox)
    svg.setAttribute("aria-hidden", "true")
    for (const d of paths) {
      const path = document.createElementNS(SVG_NS, "path")
      path.setAttribute("d", d)
      path.setAttribute("fill", "none")
      path.setAttribute("stroke", "currentColor")
      path.setAttribute("stroke-width", String(width))
      path.setAttribute("stroke-linecap", "round")
      path.setAttribute("stroke-linejoin", "round")
      svg.append(path)
    }
    return svg
  }

  /* Each group carries its own mark: the heart is DIVA's, the open-end wrench is
     the tools beside it — jaw and handle are what a 16px slot can still carry.
     The chevron at the far end is the disclosure. */
  const heart = () => icon("diva-core-heart", ["M8 13.2 3.3 8.5A3 3 0 0 1 7.5 4.3l.5.5.5-.5a3 3 0 0 1 4.2 4.2Z"], 1.5)
  /* Lucide's wrench outline, kept in its 24-unit drawing grid so its arcs stay
     exact; the 2-unit stroke lands at 1.33px in the row's 16px slot, a hair
     under the heart's and the chevron's 1.5. */
  const wrench = () => icon(
    "diva-tools-glyph",
    ["M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"],
    2,
    "0 0 24 24",
  )
  const chevron = () => icon("diva-core-chevron", ["M4.5 6 8 9.5 11.5 6"], 1.5)
  const glyphOf = (group) => (group.glyph === "heart" ? heart() : wrench())

  const railNow = () => {
    const nav = document.querySelector(NAV)
    return nav !== null && nav.getBoundingClientRect().width <= RAIL_MAX_WIDTH
  }

  /* Re-used across mutations, so the listener is bound exactly once and a
     re-render that drops a header costs one rebuild rather than a duplicate. */
  const ensureHead = (group) => {
    const existing = document.querySelector(`[data-diva-head="${group.id}"]`)
    if (existing !== null) {
      if (existing.dataset.divaCoreBound !== "true") {
        existing.dataset.divaCoreBound = "true"
        existing.addEventListener("click", toggle)
      }
      return existing
    }
    const head = document.createElement("button")
    head.type = "button"
    head.className = "diva-core-head"
    head.dataset.divaHead = group.id
    const label = Object.assign(document.createElement("span"), {
      className: "diva-core-label",
      textContent: group.label,
    })
    /* Glyph, caption, then the disclosure at the row's far edge — the same
       order a panel row reads in, so the header is a peer and not a title. */
    head.append(glyphOf(group), label, chevron())
    head.dataset.divaCoreBound = "true"
    head.addEventListener("click", toggle)
    return head
  }

  /* The header knows which group it opens, so one listener serves both layouts.
     Wide it flips the stored preference; in the rail it opens the card beside
     the column, and the preference is left alone — a layout with no room for the
     members cannot be allowed to decide what the wide list remembers. A
     keyboard activation (`detail` 0) moves focus into the card; a click does
     not, so a pointer reader is not jumped to another surface. */
  let popOpen = null
  let popFocus = false

  function toggle(event) {
    const id = event.currentTarget.dataset.divaHead
    const group = groupById(id)
    if (railNow()) {
      popFocus = event.detail === 0
      popOpen = popOpen === id ? null : id
      sync()
      return
    }
    if (group === undefined) return
    write(group, read(group) === "collapsed" ? "expanded" : "collapsed")
    sync()
  }

  const put = (node, name, value) => {
    if (node.getAttribute(name) !== value) node.setAttribute(name, value)
  }

  /* Guarded like `put`: the body observer watches the whole tree, and a card
     that rewrites an unchanged style every pass is a mutation it answers. */
  const setStyle = (node, name, value) => {
    if (node.style[name] !== value) node.style[name] = value
  }

  const follows = (node, reference) => (reference.compareDocumentPosition(node) & FOLLOWING) !== 0

  /* ------------------------------------------------------------------ the card */

  const popOf = () => document.getElementById(POP_ID)

  /* Hidden while the column is wide rather than removed: the reader's choice is
     kept, and the card is back where it was the moment the column returns to a
     rail. `display:none` keeps it out of the tab order and the accessibility
     tree while it is only set aside. */
  function hidePop(hidden) {
    const pop = popOf()
    if (pop === null) return
    const want = String(hidden)
    if (pop.dataset.divaHidden !== want) pop.dataset.divaHidden = want
  }

  /* Removed for a real end — the folder was toggled shut, the group lost its last
     panel, the point the card was anchored to is gone. `hidePop` is for a card
     that should come back. */
  function dropPop() {
    const pop = popOf()
    if (pop !== null) pop.remove()
  }

  const closePop = (focusBack = false) => {
    if (popOpen === null) return
    const id = popOpen
    popOpen = null
    popFocus = false
    dropPop()
    sync()
    if (!focusBack) return
    const head = document.querySelector(`[data-diva-head="${id}"]`)
    if (head !== null) head.focus()
  }

  /* The card's items are the group's members by accessible name, each carrying
     the glyph the rail shows for that row so the reader recognises the panel
     from the column. Clicking one clicks the shell's own row button; nothing
     here decides what a panel is. */
  function renderPop(group, head, rows) {
    let pop = popOf()
    if (pop === null) {
      pop = document.createElement("div")
      pop.id = POP_ID
      pop.className = "diva-core-pop"
      /* A group of buttons, not a menu: the shell's menus own arrow-key
         semantics, and claiming them here without implementing them would be a
         promise the card does not keep. */
      pop.setAttribute("role", "group")
      pop.addEventListener("pointerdown", (event) => event.stopPropagation())
      document.body.append(pop)
    }
    const single = rows.length === 1
    const signature = [
      group.label,
      single ? "one" : "many",
      ...rows.map((row) => `${nameOf(row)}${rowButtonOf(row)?.getAttribute("aria-current") === "page" ? "*" : ""}`),
    ].join("|")
    if (pop.dataset.divaPopKey !== signature) {
      pop.dataset.divaPopKey = signature
      pop.textContent = ""
      const caption = Object.assign(document.createElement("div"), {
        className: "diva-core-pop-head",
        textContent: group.label,
      })
      pop.setAttribute("aria-label", group.label)
      pop.append(caption)
      for (const row of rows) {
        const button = rowButtonOf(row)
        if (button === null) continue
        const item = document.createElement("button")
        item.type = "button"
        item.className = "diva-core-pop-item"
        /* No glyph is copied out of the row. A panel's mark is a plugin's own
           SVG, and some (上下文洞察) draw with `<mask>` plus an `id`: a clone
           carries that id a second time and its `url(#…)` then resolves against
           the copy still inside the shut rail, which draws a solid block. The
           name is the information here, and the rail no longer shows the icons
           the copy was meant to match. */
        item.append(Object.assign(document.createElement("span"), {
          className: "diva-core-pop-label",
          textContent: nameOf(row),
        }))
        if (button.getAttribute("aria-current") === "page") {
          item.dataset.current = "true"
          item.setAttribute("aria-current", "page")
        }
        /* Picking a member ends the visit: the card exists to reach a panel, not
           to stay on screen over it. */
        item.addEventListener("click", () => {
          button.click()
          closePop()
        })
        pop.append(item)
      }
    }
    /* The ceiling goes on before the box is measured: measured first, a card
       taller than the window would clamp its top by a height it will never
       have. */
    setStyle(pop, "maxHeight", `${Math.max(160, innerHeight - POP_EDGE * 2)}px`)
    /* Anchored on the folder's own box and kept inside the window, so a folder
       low in a long list opens upward rather than off the edge. */
    const anchor = head.getBoundingClientRect()
    const box = pop.getBoundingClientRect()
    let top = anchor.top
    const maxTop = innerHeight - box.height - POP_EDGE
    if (top > maxTop) top = Math.max(POP_EDGE, maxTop)
    let left = anchor.right + POP_GAP
    if (left + box.width > innerWidth - POP_EDGE) left = Math.max(POP_EDGE, innerWidth - POP_EDGE - box.width)
    setStyle(pop, "left", `${Math.round(left)}px`)
    setStyle(pop, "top", `${Math.round(top)}px`)
    if (popFocus) {
      popFocus = false
      const first = pop.querySelector(".diva-core-pop-item")
      if (first !== null) first.focus()
    }
  }

  /* ------------------------------------------------------------------- sync */

  function sync() {
    const nav = document.querySelector(NAV)
    const heads = [...document.querySelectorAll(HEAD)]
    if (nav === null) {
      /* React unmounts the nav for a turn while it re-renders the column, so a
         missing nav is a gap rather than the end of the column. Clearing the
         card's state here made a folder opened during a re-render lose its card
         before the next frame: the folder was still on screen and still open,
         with nothing beside it. The card is put aside for the gap; the next pass
         with a nav restores it, or finds the group gone and clears it there. */
      popFocus = false
      hidePop(true)
      for (const head of heads) head.remove()
      return
    }

    const allRows = rowsOf(nav)
    for (const row of allRows) {
      setStyle(row, "display", hiddenByDeveloperMode(row) ? "none" : "")
    }
    const rows = allRows.filter((row) => !hiddenByDeveloperMode(row))
    /* The declaration a hosted third-party row cannot write for itself. */
    announce(rows)
    /* The unpin controls are the structural signal; without at least one on the
       nav the "no unpin" test says nothing (see `unpinOf`). */
    const structural = nav.querySelector('[class*="panelUnpin"]') !== null
    const members = membersOf(rows, structural)
    const buckets = new Map(GROUPS.map((group) => [group.id, []]))
    /* One answer per row — its declaration, then that group's allow-list — and
       never where the shell happened to put it. A row with no answer stays wild:
       no bucket, so the order below never touches it. The blocks are made by that
       order, so a row whose `order` disagrees with its group is *moved* into the
       group that owns it rather than re-filed into the block it renders beside. */
    const filed = new Set()
    for (const row of members) {
      const id = baseGroupOf(row)
      if (id === null) continue
      buckets.get(id).push(row)
      filed.add(row)
    }

    if (filed.size === 0) {
      /* Nothing is claimed: every panel is unpinned, only residents are left, or
         every remaining row is wild. Either way there is nothing to group, and a
         header with no member would open onto nothing. */
      popOpen = null
      dropPop()
      for (const head of heads) head.remove()
      for (const row of rows) {
        row.classList.remove(ROW)
        delete row.dataset.divaGroup
      }
      for (const group of GROUPS) nav.removeAttribute(group.state)
      nav.removeAttribute("data-diva-rail")
      return
    }

    /* One header per non-empty group. A group with no member in this install —
       its plugin removed, its panel unpinned — takes its header with it, or it
       would open onto nothing. */
    const built = []
    const headOf = new Map()
    for (const group of GROUPS) {
      const own = buckets.get(group.id)
      if (own.length === 0) {
        nav.removeAttribute(group.state)
        for (const head of heads) if (head.dataset.divaHead === group.id) head.remove()
        continue
      }
      const head = ensureHead(group)
      headOf.set(group.id, head)
      built.push([group, head])
    }

    /* The member list in the order it should read: each group's header, then that
       group's rows, group by group. The walk starts at the claimed row that
       already sits highest, so the list keeps its place in the column and the
       resident and wild rows above it stay above it; every later node moves only
       when it is not already what comes next. An install whose plugin `order`s
       agree with its groups therefore costs no mutation at all, and a claimed
       panel that registers late — or with an order from the other group's range —
       is pulled into its own block. A row nobody claimed is not in the sequence,
       so it is never moved and never folded.
       Re-inserting a node that is already in place still queues remove+insert
       records: the nav observer would re-enter on its own edit and the page would
       never yield, which is why both tests below read `nextSibling`. */
    const sequence = []
    for (const group of GROUPS) {
      const own = buckets.get(group.id)
      if (own.length === 0) continue
      sequence.push(headOf.get(group.id), ...own)
    }
    const top = members.find((row) => filed.has(row))
    if (sequence[0].nextSibling !== top || sequence[0].parentElement !== nav) nav.insertBefore(sequence[0], top)
    let prev = sequence[0]
    for (let index = 1; index < sequence.length; index += 1) {
      const node = sequence[index]
      if (prev.nextSibling !== node) nav.insertBefore(node, prev.nextSibling)
      prev = node
    }

    /* A resident row the shell filed behind the groups comes back in front of
       them so the blocks never split two rows that belong together. Walking
       `rows` in document order keeps the residents' own relative order. */
    const first = sequence[0]
    for (const row of rows) {
      if (!residentOf(row, structural) || tailOf(row)) continue
      if (!follows(row, first)) continue
      nav.insertBefore(row, first)
    }

    /* Only marking: the order above already put every member in its block. */
    const memberOf = new Map()
    for (const group of GROUPS) for (const row of buckets.get(group.id)) memberOf.set(row, group.id)
    for (const row of rows) {
      const id = memberOf.get(row)
      const want = id !== undefined
      if (row.classList.contains(ROW) !== want) row.classList.toggle(ROW, want)
      if (want && row.dataset.divaGroup !== id) row.dataset.divaGroup = id
      if (!want && row.dataset.divaGroup !== undefined) delete row.dataset.divaGroup
    }

    const rail = nav.getBoundingClientRect().width <= RAIL_MAX_WIDTH
    /* The card's state is a choice the reader made, so a layout pass never
       destroys it. The shell mounts the wide content at the rail's width for
       150ms while the column slides, and a scroll or a viewport change can
       settle a wide pass between two rail ones — closing on that measurement
       made the card vanish the moment it was opened. Instead the card is only
       *hidden* while the column is wide, and it is back, where the reader left
       it, when the column returns to a rail. */
    put(nav, "data-diva-rail", String(rail))

    let open = null
    for (const [group, head] of built) {
      const state = read(group)
      put(nav, group.state, state)
      const active = buckets.get(group.id).some((row) => rowButtonOf(row)?.getAttribute("aria-current") === "page")
      if (active) put(head, "data-diva-active", "true")
      else head.removeAttribute("data-diva-active")
      if (popOpen === group.id) open = [group, head]
      if (rail) {
        /* A folder states whether its card is open, and says it opens one. */
        put(head, "aria-expanded", String(popOpen === group.id))
        put(head, "aria-haspopup", "true")
        put(head, "aria-controls", POP_ID)
        if (popOpen === group.id) {
          put(head, "data-diva-open", "true")
        } else {
          head.removeAttribute("data-diva-open")
        }
      } else {
        put(head, "aria-expanded", String(state === "expanded"))
        head.removeAttribute("aria-haspopup")
        head.removeAttribute("aria-controls")
        head.removeAttribute("data-diva-open")
      }
    }
    if (!rail) {
      /* A wide column has no folder to hang the card on, and its members are
         back in the list. The choice is kept, the card is put aside. */
      hidePop(popOpen !== null)
    } else if (open === null) {
      /* A rail with no folder showing the card: the group it belonged to lost
         its last panel, so there is nothing to come back to. */
      popOpen = null
      popFocus = false
      dropPop()
    } else {
      renderPop(open[0], open[1], buckets.get(open[0].id))
      hidePop(false)
    }
    watchNav(nav)
  }

  /* The nav is React's, and React replaces rows, rewrites their class when the
     active panel moves, and settles the rail 150ms after the column starts
     collapsing. Each of those leaves the groups half-built, so all three are
     watched — the writes above are guarded, so a re-run on our own edit costs a
     comparison and nothing else. */
  let navWatched = null
  const navObserver = new MutationObserver(sync)
  const watchNav = (nav) => {
    if (navWatched === nav) return
    navWatched = nav
    navObserver.observe(nav, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] })
    // The column element is the one that gains `collapsed`; the nav only changes
    // width once that class lands, so this is the rail-settle signal.
    if (nav.parentElement !== null) {
      navObserver.observe(nav.parentElement, { attributes: true, attributeFilter: ["class"] })
    }
  }

  /* Outside the card, on anything that is not a folder: shut it. A folder is
     skipped because its own click is what moves the card to another group. */
  addEventListener("pointerdown", (event) => {
    if (popOpen === null) return
    const pop = popOf()
    if (pop === null) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (pop.contains(target) || target.closest(HEAD) !== null) return
    closePop()
  }, true)

  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || popOpen === null) return
    event.preventDefault()
    closePop(true)
  })

  sync()

  let queued = null
  const queue = () => {
    if (queued !== null) return
    queued = setTimeout(() => {
      queued = null
      sync()
    }, 150)
  }
  if (document.body !== null) {
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true })
  }
  if (document.documentElement != null) {
    new MutationObserver(queue).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-diva-developer-mode"],
    })
  }
  // A dragged or resized column changes the nav's width without touching the DOM.
  // This only queues a pass: the pass re-measures the folder and re-places the
  // card, and closes it by itself if the rail is gone. Dropping the card here
  // instead made any transient viewport change — a full-page screenshot, a
  // window resize, a devtools dock — silently shut a card the reader had just
  // opened.
  addEventListener("resize", queue)
})()
