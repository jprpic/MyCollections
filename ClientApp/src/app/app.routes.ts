import { Routes } from '@angular/router';

import { CollectionPageComponent } from './components/collection-page/collection-page';
import { HomePageComponent } from './components/home-page/home-page';
import { NotFoundPageComponent } from './components/not-found-page/not-found-page';

export const routes: Routes = [
  { path: '', component: HomePageComponent },
  { path: 'collections/:collectionId', component: CollectionPageComponent },
  { path: '**', component: NotFoundPageComponent },
];
