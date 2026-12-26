import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy';

/** A failed login deletion can outlive the account. Keep only the id and when deletion was requested. */
@Entity({ tableName: 'pending_login_deletion' })
export class PendingLoginDeletion {
  @PrimaryKey({ columnType: 'text', hidden: true })
  loginId!: string;

  @Property({ columnType: 'timestamptz' })
  requestedAt!: Date;
}
