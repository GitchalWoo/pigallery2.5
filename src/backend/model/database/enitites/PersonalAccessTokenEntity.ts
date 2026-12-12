import {Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn} from 'typeorm';
import {UserEntity} from './UserEntity';
import {PersonalAccessTokenPreset, PersonalAccessTokenScope} from '../../../../common/entities/PersonalAccessTokenDTO';

const nullableBigIntTransformer = {
  from: (v: string | number | null): number | null => (v === null || v === undefined ? null : parseInt(String(v), 10)),
  to: (v: unknown): unknown => v,
};

const bigIntTransformer = {
  from: (v: string | number): number => parseInt(String(v), 10),
  to: (v: unknown): unknown => v,
};

@Entity()
export class PersonalAccessTokenEntity {
  @PrimaryGeneratedColumn({unsigned: true})
  id!: number;

  @ManyToOne(() => UserEntity, {onDelete: 'CASCADE', nullable: false})
  @JoinColumn({name: 'userId'})
  user!: UserEntity;

  @Column()
  @Index()
  userId!: number;

  @Column({type: 'varchar', length: 128})
  name!: string;

  @Column({type: 'varchar', length: 32})
  preset!: PersonalAccessTokenPreset;

  @Column({
    type: 'text',
    transformer: {
      from: (val: string): PersonalAccessTokenScope[] => (val ? JSON.parse(val) as PersonalAccessTokenScope[] : []),
      to: (val: PersonalAccessTokenScope[]): string => JSON.stringify(val ?? []),
    },
  })
  scopes!: PersonalAccessTokenScope[];

  @Column({type: 'varchar', length: 64, unique: true})
  tokenHash!: string;

  @Column({type: 'varchar', length: 64, nullable: true})
  @Index()
  previousTokenHash!: string | null;

  @Column('bigint', {
    unsigned: true,
    nullable: true,
    transformer: nullableBigIntTransformer,
  })
  previousExpiresAt!: number | null;

  @Column('bigint', {
    unsigned: true,
    transformer: bigIntTransformer,
  })
  createdAt!: number;

  @Column('bigint', {
    unsigned: true,
    transformer: bigIntTransformer,
  })
  expiresAt!: number;

  @Column('bigint', {
    unsigned: true,
    nullable: true,
    transformer: nullableBigIntTransformer,
  })
  lastUsedAt!: number | null;

  @Column('bigint', {
    unsigned: true,
    nullable: true,
    transformer: nullableBigIntTransformer,
  })
  rotatedAt!: number | null;

  @Column('bigint', {
    unsigned: true,
    nullable: true,
    transformer: nullableBigIntTransformer,
  })
  revokedAt!: number | null;
}
