import type { ShoppingChange, ShoppingList } from '@fauve/shared';
import type { Observable } from 'rxjs';

export abstract class ShoppingPort {
  abstract list(): Observable<ShoppingList>;
  abstract change(change: ShoppingChange): Observable<ShoppingList>;
}
