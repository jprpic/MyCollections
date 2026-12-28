import { Routes } from '@angular/router';

import { BundlePageComponent } from './components/bundle-page/bundle-page';
import { CollectionPageComponent } from './components/collection-page/collection-page';
import { HomePageComponent } from './components/home-page/home-page';
import { NotFoundPageComponent } from './components/not-found-page/not-found-page';

export const routes: Routes = [
  { path: '', component: HomePageComponent },
  { path: 'collections/:collectionId', component: CollectionPageComponent },
  { path: 'bundles/:bundleId/collections/:collectionId', component: BundlePageComponent },
  { path: 'bundles/:bundleId', pathMatch: 'full', component: BundlePageComponent },
  { path: '**', component: NotFoundPageComponent },
];
