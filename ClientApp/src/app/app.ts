import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

import { BackNavigationService } from './services/back-navigation.service';
import { AppMenuComponent } from './components/app-menu/app-menu';
import { SignInGatePromptComponent } from './components/sign-in-gate-prompt/sign-in-gate-prompt';

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterOutlet, AppMenuComponent, SignInGatePromptComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  // Eagerly start tracking the in-app screen history from app startup.
  private readonly backNavigation = inject(BackNavigationService);
}
