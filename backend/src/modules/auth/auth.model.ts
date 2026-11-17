import { Schema, model, type Document, type Types } from 'mongoose';

export interface IAddress {
  line1?: string;
  city?: string;
  country?: string;
}

export interface IUser extends Document {
  phone: string;
  name: string;
  email?: string;
  age?: number;
  passwordHash?: string;
  onboardingCompletedAt?: Date | null;
  locale: string;
  roles: string[];
  avatarUrl?: string;
  address?: IAddress;
  lastSeenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AddressSchema = new Schema<IAddress>(
  {
    line1:   { type: String },
    city:    { type: String },
    country: { type: String, minlength: 2, maxlength: 2 },
  },
  { _id: false },
);

const UserSchema = new Schema<IUser>(
  {
    phone: {
      type:     String,
      required: true,
      trim:     true,
      match:    /^\+[1-9]\d{7,14}$/,
    },
    name: {
      type:     String,
      required: true,
      trim:     true,
      maxlength: 120,
    },
    email: {
      type:      String,
      trim:      true,
      lowercase: true,
      maxlength: 254,
    },
    age: { type: Number, min: 13, max: 100 },
    passwordHash: { type: String, select: false },
    onboardingCompletedAt: { type: Date, default: null },
    locale: {
      type:    String,
      default: 'en',
      trim:    true,
    },
    roles: {
      type:    [String],
      default: ['traveler'],
    },
    avatarUrl: { type: String },
    address:   { type: AddressSchema },
    lastSeenAt: { type: Date },
  },
  {
    timestamps: true,
    collection: 'users',
  },
);

UserSchema.index({ phone: 1 }, { unique: true });
UserSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { email: { $type: 'string' } } });

export const User = model<IUser>('User', UserSchema);
export type UserId = Types.ObjectId;

