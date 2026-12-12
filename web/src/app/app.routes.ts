import { inject } from '@angular/core';
import { Router, type Routes } from '@angular/router';
import { AuthService } from './core/auth.service';

const signedIn = () => (inject(AuthService).user() ? true : inject(Router).parseUrl('/signin'));
const signedOut = () => (inject(AuthService).user() ? inject(Router).parseUrl('/') : true);

export const routes: Routes = [
  { path: 'signin', canActivate: [signedOut], loadComponent: () => import('./signin/signin.component').then((m) => m.SignInComponent) },
  { path: '', canActivate: [signedIn], loadComponent: () => import('./shell/shell.component').then((m) => m.ShellComponent) },
  { path: '**', redirectTo: '' },
];
