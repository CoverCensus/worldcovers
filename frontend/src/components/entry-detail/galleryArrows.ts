/**
 * Where a picture gallery's previous/next arrows sit, and the room the row of buttons under
 * each picture leaves for them (the Marking page and the cover gallery card).
 *
 * The arrows are centred on the height of the tallest slide, so in a gallery of pictures of
 * different shapes, or under a long caption, an arrow can come level with the row of buttons
 * under a shorter picture. It cannot move sideways, though: each arrow is 2.75rem wide (w-11 in
 * ui/carousel.tsx) and starts 0.5rem in from its edge of the carousel (left-2 / right-2), so it
 * stays inside a strip from 0.5rem to 3.25rem. A row that keeps 3.5rem clear on each side
 * (px-14) therefore never has a button under an arrow, whatever the picture's size.
 *
 * The three values depend on one another: change one and the sum above has to be done again.
 */
export const GALLERY_PREVIOUS_ARROW = "left-2";
export const GALLERY_NEXT_ARROW = "right-2";
export const CLEAR_OF_GALLERY_ARROWS = "px-14";
