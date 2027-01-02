import mongoose from "mongoose";
import bcrypt from "bcryptjs";
const { Schema, model } = mongoose;
const str = { type: String, trim: true };
const req = { ...str, required: true };
const pick = (...v) => ({ type: String, enum: v, default: v[0] });
const ref = (name) => ({ type: Schema.Types.ObjectId, ref: name, required: true });

const rule = (regex, message) => ({ type: String, trim: true, match: [regex, message] });
const person = { ...rule(/^\p{L}[\p{L} .'-]+$/u, "Name can only contain letters (at least 2)"), required: [true, "Name is required"] };
const phone = { ...rule(/^03\d{9}$/, "Phone number must look like 03001234567"), required: [true, "Phone number is required"] };

const strong = [/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/, "Password needs 8 or more characters with a capital letter, a small letter, a number and a symbol"];

const user = new Schema({
  name: person,
  email: { ...req, unique: true, lowercase: true },
  password: { type: String, required: true, match: strong, select: false },
  role: pick("receptionist", "manager", "housekeeping", "maintenance", "admin"),
  active: pick("yes", "no"),
});
user.pre("save", async function () {
  if (this.isModified("password")) this.password = await bcrypt.hash(this.password, 10);
});

export const User = model("User", user);
export const Setting = model("Setting", new Schema({
  taxRate: { type: Number, min: [0, "Tax cannot be negative"], max: [100, "Tax cannot be over 100"], default: 0 },
  roomTypes: { ...str, default: "Single, Double, Deluxe, Suite" },
  policies: str,
}));
export const Room = model("Room", new Schema({
  number: { ...rule(/^\d{1,5}$/, "Room number can only contain numbers"), required: true, unique: true },
  type: req,
  price: { type: Number, required: true, min: 0 },
  status: pick("available", "occupied", "cleaning", "maintenance"),
}));
const guest = new Schema({
  name: person, phone, email: str, preferences: rule(/^[\p{L}\d ,.'-]{0,100}$/u, "Preferences: up to 100 letters, numbers, spaces, commas and full stops"),
  idNumber: rule(/^(\d{5}-\d{7}-\d|[A-Za-z]{2}\d{7})$/, "Enter CNIC as 12345-1234567-1 or passport as AB1234567"),
  accountEmail: { type: String, trim: true, lowercase: true, unique: true, sparse: true },
  password: { type: String, match: strong, select: false },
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
  assignedTo: str,
  guest: { type: Schema.Types.ObjectId, ref: "Guest" },
  type: pick("cleaning", "maintenance", "room service", "wake-up call", "transport"),
  details: str,
  status: pick("pending", "in progress", "done"),
}, { timestamps: true }));
export const Feedback = model("Feedback", new Schema({
  guestName: person,
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: str,
}, { timestamps: true }));
