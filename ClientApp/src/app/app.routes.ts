import { Routes } from '@angular/router';

import { BundlePageComponent } from './components/bundle-page/bundle-page';
import { CollectionPageComponent } from './components/collection-page/collection-page';
import { HomePageComponent } from './components/home-page/home-page';
import { NotFoundPageComponent } from './components/not-found-page/not-found-page';
import { PrintViewComponent } from './components/print-view/print-view';
import { ReaderBundlePageComponent } from './components/reader-bundle-page/reader-bundle-page';
import { ReaderCollectionPageComponent } from './components/reader-collection-page/reader-collection-page';

export const routes: Routes = [
  { path: '', component: HomePageComponent },
  {
    path: 'collections/:collectionId/print',
    component: PrintViewComponent,
    data: { printTarget: 'collection' },
  },
  { path: 'collections/:collectionId', component: CollectionPageComponent },
  {
    path: 'bundles/:bundleId/print',
    component: PrintViewComponent,
    data: { printTarget: 'bundle' },
  },
  { path: 'bundles/:bundleId/collections/:collectionId', component: BundlePageComponent },
  { path: 'bundles/:bundleId', pathMatch: 'full', component: BundlePageComponent },
  { path: 'c/:collectionId', component: ReaderCollectionPageComponent },
  { path: 'b/:bundleId', pathMatch: 'full', component: ReaderBundlePageComponent },
  { path: 'b/:bundleId/collections/:collectionId', component: ReaderBundlePageComponent },
  { path: '**', component: NotFoundPageComponent },
];
