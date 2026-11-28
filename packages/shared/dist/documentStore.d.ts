/**
 * DocumentStore — platform-agnostic document storage port.
 * Firestore is the first adapter; SQL, Mongo, or SQLite can implement this interface.
 */
export type DocumentData = Record<string, unknown>;
export type DocumentWhereOp = "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "array-contains";
export type DocumentWhere = {
    field: string;
    op: DocumentWhereOp;
    value: unknown;
};
export type DocumentQueryOpts = {
    where?: DocumentWhere[];
    orderBy?: {
        field: string;
        direction?: "asc" | "desc";
    };
    limit?: number;
    startAfter?: unknown;
    select?: string[];
};
export type DocumentBatchOp = {
    op: "set";
    path: string;
    data: DocumentData;
    merge?: boolean;
} | {
    op: "update";
    path: string;
    data: DocumentData;
} | {
    op: "delete";
    path: string;
};
export interface DocumentStore {
    get(path: string): Promise<DocumentData | null>;
    set(path: string, data: DocumentData, opts?: {
        merge?: boolean;
    }): Promise<void>;
    /** Partial field update (adapter may map to vendor update semantics). */
    update(path: string, data: DocumentData): Promise<void>;
    delete(path: string): Promise<void>;
    /** List documents under a collection path (optional where / orderBy / limit). */
    query(collectionPath: string, opts?: DocumentQueryOpts): Promise<DocumentData[]>;
    /** Optional collection count (with optional where filters). */
    count?(collectionPath: string, opts?: {
        where?: DocumentWhere[];
    }): Promise<number>;
    /** Multi-doc write. Adapter may chunk vendor limits (e.g. Firestore 500). */
    batch(ops: DocumentBatchOp[]): Promise<void>;
}
