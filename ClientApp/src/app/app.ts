import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { AppMenuComponent } from './components/app-menu/app-menu';
import { SignInGatePromptComponent } from './components/sign-in-gate-prompt/sign-in-gate-prompt';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, AppMenuComponent, SignInGatePromptComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {}
