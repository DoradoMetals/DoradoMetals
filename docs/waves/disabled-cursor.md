# Lane `disabled-cursor`

Jacob, 2026-12-13: *"disabled button needs cursor disabled."* Button and Icon
Button were fixed in `orders-header` (item 30, item 42 of
`docs/waves/staging-fixes-2026-12-13.md`). This lane gives every other
control in `@dorado/components` the same behaviour. No Figma change: a cursor
and the absence of a hover look are not drawn. No frontend or API change.

## The rule

A disabled control shows `cursor: not-allowed`, does nothing, and does not
change on hover.

An element with `pointer-events: none` never receives the pointer, so the
cursor of what lies under it shows. The element that shows the cursor
therefore has pointer events on, and something else stops the action. Four
cases:

1. **A native control with the `disabled` attribute** (`button`, `input`,
   `textarea`). It carries `disabled:cursor-not-allowed` and no
   `pointer-events-none`. The attribute stops click, focus and typing. As
   with Button, it passes no `onPointerDown` to a wrapper when disabled (a
   Radix trigger opens on pointer-down).
2. **A Radix part that owns `disabled`** (`data-[disabled]`: menu item,
   select trigger, slider, tabs trigger). It carries
   `data-[disabled]:cursor-not-allowed` (or `disabled:` where Radix sets the
   attribute) and no `pointer-events-none`. Radix stops the action; a test
   proves it for each part.
3. **A wrapper that is disabled by class only** (the roots in Quantity
   Stepper, Upload, Slider Field, the Table control at `Table.tsx:90`, the
   static Chip at `Chip.tsx:69`). The wrapper carries `cursor-not-allowed`
   and has pointer events; what is inside it takes no pointer event
   (`pointer-events-none` on the children, or a real `disabled` on each
   inner control). The lane agent picks the one that keeps every handler
   silent, per component, and says which.
4. **A link with `aria-disabled`**. An anchor has no native `disabled`. It
   carries `aria-disabled:cursor-not-allowed`, no `pointer-events-none`, and
   a click does not navigate and calls no `onClick`. It is not in the tab
   order.

**No hover look when disabled.** A hover class on a control that can be
disabled applies only while it is enabled (`enabled:hover:…`, or a
`disabled:hover:…` / `data-[disabled]:hover:…` that restores the resting
value, or a later-sorted disabled class that wins, as on Button). The
Checkbox is the known case (`Checkbox.tsx:15-16`: checked goes from opacity
0.5 to 0.85, unchecked changes ground and border). Radio, Switch, Chip, Tabs,
Link, the Quantity Stepper buttons and the Field controls are checked for the
same flaw.

## In scope (`packages/components/src`)

`field/Field.tsx` (Input, Select, Multiselect, Autocomplete, Chat composer,
Date Range Picker read it), `textarea/Textarea.tsx`,
`date-picker/DateRangePicker.tsx:115`, `chip/Chip.tsx`, `tabs/Tabs.tsx`,
`menu/Menu.tsx`, `quantity-stepper/QuantityStepper.tsx`,
`slider/Slider.tsx`, `slider-field/SliderField.tsx`, `upload/Upload.tsx`,
`table/Table.tsx:90`, `link/Link.tsx`, `checkbox/Checkbox.tsx`, and any
other control the test agent finds with `pointer-events-none` on a disabled
state or a hover look that survives `disabled`.

Out of scope: `[&_svg]:pointer-events-none` (an icon inside a control), the
Button (done), any change of size, colour or opacity at rest, any new prop.

## Tests (ruling 153)

jsdom computes no cursor and no hover, so the tests pin two things per
control:

- **Classes.** The disabled element (or wrapper) carries the cursor class
  and not its own `pointer-events-none`; each hover class is guarded as
  above. The tests that pin the old class list (`Chip.behaviour`,
  `Textarea.behaviour`, `Input.behaviour`, `Multiselect.behaviour`,
  `Select.behaviour`, `Autocomplete.behaviour`, `Chat.behaviour`,
  `DateRangePicker.behaviour`, `Link.test`) are updated, not deleted.
- **Behaviour.** With the control disabled, a click, a pointer-down and a
  key press call no handler, change no value, open no popover or menu, and a
  disabled link does not navigate. A clickable parent: record what happens
  to a click on the disabled control inside it (Button's answer is at gate
  43: the click does not reach the parent) and keep one answer for all.

The coverage gate on `packages/components` is 98/96/99/99 and branches sit
near 96.04: new branches come with their tests.

## Decided after the test agent's census (orchestrator, 2026-12-13)

The census is `tools/disabled-cursor-census.txt`: 19 disabled
`pointer-events-none` sites and 20 hover looks without a guard, in 21 source
files. 79 tests are red on dev (71 new, 8 pinned lists).

- **Scope grows to what the census found.** Calendar disabled day and its
  arrows, Popover trigger, TabsNav span, a disabled Table row under the
  body's row hover, the Autocomplete input, the Multiselect disabled item
  label, a Time Picker slot that is not available, the OTP Input overlay,
  the Quantity Stepper input, the Slider thumb, and the Upload "browse" text
  and Clear all. Out: Rating (read-only, not disabled) and parts with no
  disabled state.
- **A handler is stopped for real, not by CSS only.** Where a keyboard or a
  script can still reach a control inside a disabled wrapper (Upload Clear
  all fires on Enter today; a disabled Table row passes its handlers on),
  the inner control gets a real `disabled` or the handler is not passed.
  `pointer-events-none` on a child is allowed for the pointer; it is not
  enough alone.
- **A click on a disabled control does not reach a clickable parent.** One
  answer for every control, as on Button: the Quantity Stepper root and an
  `aria-disabled` Link stop the click.
- **A native control passes no `onPointerDown` while disabled** (Input,
  Textarea, the Autocomplete input, Chip), as Button does.
- **A full Upload** (`maxFiles` reached) shows the not-allowed cursor on its
  drop zone. It already ignores a drop; it is not dimmed. Jacob can veto.
