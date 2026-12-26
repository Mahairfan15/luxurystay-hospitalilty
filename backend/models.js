import mongoose from "mongoose";
import bcrypt from "bcryptjs";
const { Schema, model } = mongoose;
const str = { type: String, trim: true };
const req = { ...str, required: true };
const pick = (...v) => ({ type: String, enum: v, default: v[0] });
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true });

const user = new Schema({
  name: req,
  email: { ...req, unique: true, lowercase: true },
  password: { type: String, required: true, minlength: 6, select: false },
  role: pick("receptionist", "manager", "housekeeping", "admin"),
  active: pick("yes", "no"),
});
user.pre("save", async function () {
  if (this.isModified("password")) this.password = await bcrypt.hash(this.password, 10);
});

export const User = model("User", user);
export const Room = model("Room", new Schema({
  number: { ...req, unique: true },
  type: pick("Single", "Double", "Deluxe", "Suite"),
  price: { type: Number, required: true, min: 0 },
  status: pick("available", "occupied", "cleaning", "maintenance"),
}));
const guest = new Schema({
  name: req, phone: req, email: str, idNumber: str, preferences: str,
  accountEmail: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
  password: { type: String, minlength: 8, select: false },
  consentAt: Date,
});
guest.pre("save", async function () {
  if (this.password && this.isModified("password")) this.password = await bcrypt.hash(this.password, 10);
});
export const Guest = model("Guest", guest);
export const Booking = model("Booking", new Schema({
  guest: ref("Guest"),
  room: ref("Room"),
  from: { type: Date, required: true },
  to: { type: Date, required: true },
  rate: Number,
  status: pick("reserved", "checked-in", "checked-out", "cancelled"),
  extras: [{ name: req, amount: { type: Number, required: true, min: 0 } }],
  bill: { nights: Number, roomTotal: Number, extrasTotal: Number, tax: Number, total: Number },
}, { timestamps: true }));
export const Task = model("Task", new Schema({
  room: req,
  guest: { type: Schema.Types.ObjectId, ref: "Guest" },
  type: pick("cleaning", "maintenance", "room service", "wake-up call", "transport"),
  details: str,
  status: pick("pending", "in progress", "done"),
}, { timestamps: true }));
export const Feedback = model("Feedback", new Schema({
  guestName: req,
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: str,
}, { timestamps: true }));
