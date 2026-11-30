import {ChangeDetectionStrategy, Component, input} from '@angular/core';
import {NgIconComponent} from '@ng-icons/core';

/**
 * A toast card: a colored status icon, a title and a text, an optional action (e.g. the close button)
 * and a thin colored bar at the bottom that counts down until the toast hides.
 *
 * Content: <span toastTitle>title</span>, the text, and an element with the toastAction attribute.
 */
@Component({
  selector: 'app-toast-card',
  templateUrl: './toast-card.component.html',
  styleUrls: ['./toast-card.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgIconComponent]
})
export class ToastCardComponent {
  readonly icon = input.required<string>();
  // Bootstrap color name: primary, secondary, success, danger, warning
  readonly color = input.required<string>();
  // ms; the bar shrinks over this time, pausing while the mouse is over the card. Only shows it, the owner hides the card.
  readonly countdown = input<number | null>(null);
}
