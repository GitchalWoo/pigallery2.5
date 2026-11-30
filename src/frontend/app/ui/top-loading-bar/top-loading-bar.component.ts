import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {LoadingBarService} from '../../model/loading-bar.service';

@Component({
  selector: 'app-top-loading-bar',
  templateUrl: './top-loading-bar.component.html',
  styleUrls: ['./top-loading-bar.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: []
})
export class TopLoadingBarComponent {
  readonly active = input<boolean>();
  readonly suppressed = input(false);
  readonly zIndex = input<number>();

  readonly isBarActive = computed((): boolean => {
    if (this.suppressed()) {
      return false;
    }
    return this.active() ?? this.loadingBarService.isLoading();
  });

  constructor(public loadingBarService: LoadingBarService) {}
}

