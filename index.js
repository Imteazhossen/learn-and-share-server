// =====================================================================
//  LEARN&SHARE (SkillSwap) — SERVER  (index.js)
// =====================================================================
//  File map (top to bottom):
//    1) Imports + app setup
//    2) normalizeEmail                 (cleans the email sent by the page)
//    3) Classes for the My Profile page (HttpError, Validator, Service)
//    4) run(): database + all routes
// =====================================================================

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion } = require('mongodb');

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

const user = encodeURIComponent(process.env.DB_USER);
const pass = encodeURIComponent(process.env.DB_PASS);

const uri = `mongodb://${user}:${pass}@ac-5eoqwev-shard-00-00.qhpvflf.mongodb.net:27017,ac-5eoqwev-shard-00-01.qhpvflf.mongodb.net:27017,ac-5eoqwev-shard-00-02.qhpvflf.mongodb.net:27017/?ssl=true&replicaSet=atlas-5sgnbr-shard-0&authSource=admin`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

// =====================================================================
//  2) WHO IS ASKING?  (no tokens)
// =====================================================================
//  The React page sends the logged-in student's email in the URL, for
//  example:  GET /profile/student@gmail.edu   (same style as GET /users/:email)
//  normalizeEmail cleans it (trim + lowercase) so it matches the email
//  saved in the database. It gives back null when the email looks wrong.
//
//  NOTE: without a login token the server trusts the email it receives.
//  That is fine for local development and demos. Before a real launch,
//  add a token check in front of these routes.
// =====================================================================
const normalizeEmail = (value) => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.includes('@') ? email : null;
};

// =====================================================================
//  3) MY PROFILE PAGE — CLASSES
// =====================================================================
//  OOP / SOLID used here:
//    - HttpError        : inheritance (a special kind of Error with a status)
//    - ProfileValidator : ONLY checks and cleans data (single job)
//    - ProfileService   : ONLY talks to the database (single job)
//    - Routes (in run)  : ONLY receive the request and send the answer
// =====================================================================

// A normal Error that also remembers an HTTP status number
// (400 = bad data, 401 = not logged in, 404 = not found, 409 = conflict)
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Checks what the browser sent and cleans it.
// We NEVER trust the browser, so only allowed fields get through.
// (Nobody can sneak in "role" or "credits" through the profile page.)
class ProfileValidator {
  static GENDERS = ['male', 'female'];

  // Must match the list in MyProfile.jsx
  static EDU_LEVELS = ['SSC / Dakhil', 'HSC / Alim', 'Diploma', 'Bachelor / Honours', 'Masters'];

  static MAX_EDUCATION = 6;
  static MAX_CREDIT_REQUEST = 50; // most credits one request can ask for

  // Turns anything into a trimmed string ("" if it is not text)
  static cleanText(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  static MAX_SKILLS = 12; // per list (teach / learn)
  static MAX_SKILL_LENGTH = 30;

  // Cleans a list of skill names: trims, removes empty and duplicate ones
  static cleanSkills(list, label, errors) {
    const raw = Array.isArray(list) ? list : [];
    const seen = new Set();
    const result = [];

    for (const item of raw) {
      const skill = ProfileValidator.cleanText(item);
      if (!skill) continue;
      if (skill.length > ProfileValidator.MAX_SKILL_LENGTH) {
        errors.push(`${label}: "${skill.slice(0, 12)}..." is too long (max ${ProfileValidator.MAX_SKILL_LENGTH} characters).`);
        continue;
      }
      const key = skill.toLowerCase();
      if (seen.has(key)) continue; // same skill twice -> keep one
      seen.add(key);
      result.push(skill);
    }

    if (result.length > ProfileValidator.MAX_SKILLS) {
      errors.push(`${label}: you can add at most ${ProfileValidator.MAX_SKILLS} skills.`);
    }
    return result.slice(0, ProfileValidator.MAX_SKILLS);
  }

  // A link is optional, but if it exists it must start with http:// or https://
  static cleanLink(value, label, errors) {
    const link = ProfileValidator.cleanText(value);
    if (!link) return '';
    if (link.length > 200 || !/^https?:\/\/\S+$/i.test(link)) {
      errors.push(`${label} link must start with http:// or https://`);
      return '';
    }
    return link;
  }

  // ---- Profile data ----
  static validateProfile(body = {}) {
    const errors = [];
    const thisYear = new Date().getFullYear();

    const bio = ProfileValidator.cleanText(body?.bio);
    const university = ProfileValidator.cleanText(body?.university);
    const department = ProfileValidator.cleanText(body?.department);
    const gender = ProfileValidator.cleanText(body?.gender);
    const headline = ProfileValidator.cleanText(body?.headline);
    const location = ProfileValidator.cleanText(body?.location);

    if (headline.length > 80) errors.push('Headline can be at most 80 characters.');
    if (location.length > 80) errors.push('Location can be at most 80 characters.');
    if (bio.length > 500) errors.push('Bio can be at most 500 characters.');
    if (university.length > 100) errors.push('University name is too long.');
    if (department.length > 100) errors.push('Department name is too long.');
    if (gender !== '' && !ProfileValidator.GENDERS.includes(gender)) {
      errors.push('Gender must be male or female.');
    }

    // Skills: what I can teach / what I want to learn
    const skillsToTeach = ProfileValidator.cleanSkills(body?.skillsToTeach, 'Skills I can teach', errors);
    const skillsToLearn = ProfileValidator.cleanSkills(body?.skillsToLearn, 'Skills I want to learn', errors);

    // Social links (all optional)
    const links = {
      github: ProfileValidator.cleanLink(body?.links?.github, 'GitHub', errors),
      linkedin: ProfileValidator.cleanLink(body?.links?.linkedin, 'LinkedIn', errors),
      portfolio: ProfileValidator.cleanLink(body?.links?.portfolio, 'Portfolio', errors),
    };

    // Education list
    const rawList = Array.isArray(body?.education) ? body.education : [];
    if (rawList.length > ProfileValidator.MAX_EDUCATION) {
      errors.push(`You can add at most ${ProfileValidator.MAX_EDUCATION} education entries.`);
    }

    const education = rawList.slice(0, ProfileValidator.MAX_EDUCATION).map((item, index) => {
      const label = `Education #${index + 1}`;
      const level = ProfileValidator.cleanText(item?.level);
      const institute = ProfileValidator.cleanText(item?.institute);
      const board = ProfileValidator.cleanText(item?.board).slice(0, 40);
      const group = ProfileValidator.cleanText(item?.group).slice(0, 40);

      if (!ProfileValidator.EDU_LEVELS.includes(level)) errors.push(`${label}: choose a valid level.`);
      if (!institute) errors.push(`${label}: institute name is required.`);
      if (institute.length > 120) errors.push(`${label}: institute name is too long.`);

      // GPA is optional. Bangladesh GPA is out of 5.
      let gpa = '';
      if (item?.gpa !== '' && item?.gpa != null) {
        gpa = Number(item.gpa);
        if (Number.isNaN(gpa) || gpa < 0 || gpa > 5) {
          errors.push(`${label}: GPA must be between 0 and 5.`);
          gpa = '';
        }
      }

      // Passing year is optional
      let passingYear = '';
      if (item?.passingYear !== '' && item?.passingYear != null) {
        passingYear = Number(item.passingYear);
        if (!Number.isInteger(passingYear) || passingYear < 1980 || passingYear > thisYear + 6) {
          errors.push(`${label}: passing year looks wrong.`);
          passingYear = '';
        }
      }

      return { level, institute, board, group, gpa, passingYear };
    });

    return {
      errors,
      data: {
        headline,
        bio,
        university,
        department,
        location,
        gender,
        skillsToTeach,
        skillsToLearn,
        links,
        education,
      },
    };
  }

  // ---- Credit request data ----
  static validateCreditRequest(body = {}) {
    const errors = [];
    const amount = Number(body?.amount);
    const reason = ProfileValidator.cleanText(body?.reason);

    if (!Number.isInteger(amount) || amount < 1 || amount > ProfileValidator.MAX_CREDIT_REQUEST) {
      errors.push(`Amount must be a whole number from 1 to ${ProfileValidator.MAX_CREDIT_REQUEST}.`);
    }
    if (reason.length > 200) errors.push('Reason can be at most 200 characters.');

    return { errors, data: { amount, reason } };
  }
}

// All database work for the profile page.
// The collections are given from outside (we do not create them here),
// so this class is easy to reuse and easy to test.
class ProfileService {
  constructor(usersCollection, creditRequestsCollection) {
    this.users = usersCollection;
    this.creditRequests = creditRequestsCollection;
  }

  // Get one user by email (throws a clear error if something is wrong)
  async getProfile(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const found = await this.users.findOne({ email });
    if (!found) throw new HttpError(404, 'User not found.');
    return found;
  }

  // Save bio, university, department, picture choice and education
  async updateProfile(email, body) {
    await this.getProfile(email); // makes sure the user really exists

    const { errors, data } = ProfileValidator.validateProfile(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    await this.users.updateOne({ email }, { $set: { ...data, profileUpdatedAt: new Date() } });
    return this.getProfile(email);
  }

  // "Delete" = empty the profile details. The account, role and credits stay.
  async clearProfile(email) {
    await this.getProfile(email);

    await this.users.updateOne(
      { email },
      {
        $set: {
          headline: '',
          bio: '',
          university: '',
          department: '',
          location: '',
          gender: '',
          skillsToTeach: [],
          skillsToLearn: [],
          links: { github: '', linkedin: '', portfolio: '' },
          education: [],
          profileUpdatedAt: new Date(),
        },
      }
    );
    return this.getProfile(email);
  }

  // Student asks the admin for credits
  async requestCredits(email, body) {
    const found = await this.getProfile(email);

    const { errors, data } = ProfileValidator.validateCreditRequest(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    // Only ONE pending request at a time
    const alreadyPending = await this.creditRequests.findOne({ email, status: 'pending' });
    if (alreadyPending) {
      throw new HttpError(409, 'You already have a pending credit request.');
    }

    const newRequest = {
      email,
      name: found?.name ?? '',
      amount: data.amount,
      reason: data.reason,
      status: 'pending',
      createdAt: new Date(),
    };

    const result = await this.creditRequests.insertOne(newRequest);
    return { ...newRequest, _id: result.insertedId };
  }

  // The latest 10 requests of this student
  async listMyCreditRequests(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    return this.creditRequests.find({ email }).sort({ createdAt: -1 }).limit(10).toArray();
  }
}

// =====================================================================
//  4) run(): DATABASE + ROUTES
// =====================================================================
async function run() {
  try {
    await client.connect();

    // ---------- Database & Collections ----------
    const db = client.db('learn_and_share_user');
    const usersCollection = db.collection('users');
    const creditRequestsCollection = db.collection('creditRequests'); // NEW

    // =================================================================
    //  USERS (your existing routes — unchanged)
    // =================================================================

    // Create or update user profile after registration
    app.post('/users', async (req, res) => {
      try {
        const { name, email, created_at, last_login } = req.body;

        // Validate email
        if (!email || typeof email !== 'string') {
          return res.status(400).json({ message: 'Email is required' });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Check existing user
        const existingUser = await usersCollection.findOne({ email: normalizedEmail });

        if (existingUser) {
          await usersCollection.updateOne(
            { email: normalizedEmail },
            { $set: { last_login: last_login || new Date().toISOString() } }
          );

          return res.status(200).json({
            message: 'User already exists',
            user: existingUser,
          });
        }

        // Create new user
        const newUser = {
          name: (name || '').trim(),
          email: normalizedEmail,

          // Always assign the default role from backend
          role: 'user',

          // Initial registration credits
          credits: 20,

          status: 'active',

          created_at: created_at || new Date().toISOString(),

          last_login: last_login || new Date().toISOString(),
        };

        // Save user to MongoDB
        const result = await usersCollection.insertOne(newUser);

        return res.status(201).json({
          success: true,
          message: 'User created successfully',
          insertedId: result.insertedId,
          user: { _id: result.insertedId, ...newUser },
        });
      } catch (error) {
        console.error('Error in POST /users:', error);

        return res.status(500).json({
          success: false,
          message: 'Failed to save user',
        });
      }
    });

    // Fetch a single user by email
    app.get('/users/:email', async (req, res) => {
      try {
        const email = decodeURIComponent(req.params.email).trim().toLowerCase();

        if (!email) {
          return res.status(400).json({ message: 'Email is required' });
        }

        const userDoc = await usersCollection.findOne({ email });

        if (!userDoc) {
          return res.status(404).json({ message: 'User not found' });
        }

        return res.status(200).json(userDoc);
      } catch (err) {
        console.error('Error in GET /users/:email:', err);
        return res.status(500).json({ message: 'Failed to fetch user' });
      }
    });

    // =================================================================
    //  MY PROFILE PAGE (NEW)
    // =================================================================

    // One service object used by every route below
    const profileService = new ProfileService(usersCollection, creditRequestsCollection);

    // The student's email: from the URL (/profile/:email) or, for POST, from the body
    const getEmail = (req) => normalizeEmail(req?.params?.email ?? req?.body?.email);

    // Sends a clean error answer for every profile route
    const sendError = (res, error) => {
      const status = error?.status ?? 500;
      const message = error?.status ? error.message : 'Server error. Please try again.';
      if (!error?.status) console.error('Profile route error:', error);
      res.status(status).send({ message });
    };

    // GET /profile/:email  -> my profile (includes credits)
    app.get('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.getProfile(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });

    // PUT /profile/:email  -> save bio, university, department, picture, education
    app.put('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.updateProfile(getEmail(req), req?.body));
      } catch (error) {
        sendError(res, error);
      }
    });

    // DELETE /profile/:email  -> clear my profile details (account stays)
    app.delete('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.clearProfile(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });

    // POST /credit-requests  -> ask the admin for credits (email is in the body)
    app.post('/credit-requests', async (req, res) => {
      try {
        const created = await profileService.requestCredits(getEmail(req), req?.body);
        res.status(201).send(created);
      } catch (error) {
        sendError(res, error);
      }
    });

    // GET /credit-requests/my/:email  -> my latest credit requests
    app.get('/credit-requests/my/:email', async (req, res) => {
      try {
        res.send(await profileService.listMyCreditRequests(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });
    // =====================================================================
//  LEARN&SHARE — MY AVAILABILITY PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> classes: ABOVE run()   (next to your ProfileValidator code)
//    PART B -> routes : INSIDE run(), right AFTER your profile routes
//
//  This code re-uses things you already have from the profile page:
//    - usersCollection, HttpError
//    - getEmail and sendError (defined inside run() in the profile routes)
//
//  HOW IT IS SAVED (inside the student's document in "users"):
//    availability: {
//      teach: { sat: [ { start: "18:00", end: "20:00" } ], sun: [], mon: [], tue: [], wed: [], thu: [], fri: [] },
//      learn: { ...same shape... },
//      sessionLength: 60,        // preferred minutes per session
//      mode: "Online",           // Online | In-person | Both
//      note: "Prefer evenings",  // optional message
//      timezone: "Asia/Dhaka",
//      updatedAt: Date
//    }
//    teach = times I can GIVE tuition   |   learn = times I can TAKE tuition
//    Times are 24-hour "HH:MM" text (easy to sort and compare).
//
//  OOP / SOLID used here:
//    - AvailabilityValidator : ONLY checks and cleans data (single job)
//    - AvailabilityService   : ONLY talks to the database (single job)
//    - Routes                : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASSES  (above run())
// =====================================================================

// ---------------------------------------------------------------------
// AvailabilityValidator: checks what the browser sent and cleans it
// ---------------------------------------------------------------------
class AvailabilityValidator {
  // Bangladesh week: Saturday first
  static DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];
  static DAY_NAMES = {
    sat: 'Saturday', sun: 'Sunday', mon: 'Monday', tue: 'Tuesday',
    wed: 'Wednesday', thu: 'Thursday', fri: 'Friday',
  };
  static SIDES = { teach: 'Giving tuition', learn: 'Taking tuition' };

  // Must match the lists in MyAvailability.jsx
  static SESSION_LENGTHS = [30, 45, 60, 90, 120];
  static MODES = ['Online', 'In-person', 'Both'];

  static MAX_SLOTS_PER_DAY = 4;
  static MIN_MINUTES = 30;   // shortest time window
  static EARLIEST = 5 * 60;  // 05:00
  static LATEST = 23 * 60 + 59; // 23:59
  static MAX_NOTE = 200;

  // "18:30" -> 1110 (minutes since midnight). Returns null if the text is not a time.
  static toMinutes(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof value === 'string' ? value.trim() : '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  // Checks ONE side (teach or learn): 7 days, each with a list of time windows
  static cleanSide(sideKey, input, errors) {
    const label = AvailabilityValidator.SIDES[sideKey];
    const result = {};

    for (const day of AvailabilityValidator.DAYS) {
      const dayName = AvailabilityValidator.DAY_NAMES[day];
      const raw = Array.isArray(input?.[day]) ? input[day] : [];

      if (raw.length > AvailabilityValidator.MAX_SLOTS_PER_DAY) {
        errors.push(`${label} - ${dayName}: at most ${AvailabilityValidator.MAX_SLOTS_PER_DAY} time windows per day.`);
      }

      // 1) Check every window on its own
      const slots = [];
      for (const item of raw.slice(0, AvailabilityValidator.MAX_SLOTS_PER_DAY)) {
        const start = AvailabilityValidator.toMinutes(item?.start);
        const end = AvailabilityValidator.toMinutes(item?.end);

        if (start === null || end === null) {
          errors.push(`${label} - ${dayName}: time must look like 18:30.`);
          continue;
        }
        if (start < AvailabilityValidator.EARLIEST || end > AvailabilityValidator.LATEST) {
          errors.push(`${label} - ${dayName}: times must be between 5:00 AM and 11:59 PM.`);
          continue;
        }
        if (end - start < AvailabilityValidator.MIN_MINUTES) {
          errors.push(`${label} - ${dayName}: each window must be at least ${AvailabilityValidator.MIN_MINUTES} minutes.`);
          continue;
        }
        slots.push({ start: item.start.trim(), end: item.end.trim(), s: start, e: end });
      }

      // 2) Sort by start time and make sure windows do not overlap
      slots.sort((a, b) => a.s - b.s);
      for (let i = 1; i < slots.length; i += 1) {
        if (slots[i].s < slots[i - 1].e) {
          errors.push(`${label} - ${dayName}: time windows overlap.`);
          break;
        }
      }

      result[day] = slots.map(({ start, end }) => ({ start, end }));
    }
    return result;
  }

  // Checks the whole form
  static validate(body = {}) {
    const errors = [];

    const teach = AvailabilityValidator.cleanSide('teach', body?.teach, errors);
    const learn = AvailabilityValidator.cleanSide('learn', body?.learn, errors);

    const sessionLength = Number(body?.sessionLength ?? 60);
    if (!AvailabilityValidator.SESSION_LENGTHS.includes(sessionLength)) {
      errors.push(`Session length must be one of: ${AvailabilityValidator.SESSION_LENGTHS.join(', ')} minutes.`);
    }

    const mode = typeof body?.mode === 'string' && body.mode.trim() ? body.mode.trim() : 'Online';
    if (!AvailabilityValidator.MODES.includes(mode)) errors.push('Mode must be Online, In-person or Both.');

    const note = typeof body?.note === 'string' ? body.note.trim() : '';
    if (note.length > AvailabilityValidator.MAX_NOTE) {
      errors.push(`Note can be at most ${AvailabilityValidator.MAX_NOTE} characters.`);
    }

    return { errors, data: { teach, learn, sessionLength, mode, note, timezone: 'Asia/Dhaka' } };
  }
}

// ---------------------------------------------------------------------
// AvailabilityService: all database work for the availability page
// ---------------------------------------------------------------------
class AvailabilityService {
  constructor(usersCollection) {
    this.users = usersCollection;
  }

  // 7 empty days: { sat: [], sun: [], ... }
  static emptyDays() {
    return Object.fromEntries(AvailabilityValidator.DAYS.map((day) => [day, []]));
  }

  // Always gives back a COMPLETE object, even for users who never saved anything
  normalize(stored) {
    const side = (input) =>
      Object.fromEntries(
        AvailabilityValidator.DAYS.map((day) => [day, Array.isArray(input?.[day]) ? input[day] : []])
      );

    return {
      teach: side(stored?.teach),
      learn: side(stored?.learn),
      sessionLength: AvailabilityValidator.SESSION_LENGTHS.includes(Number(stored?.sessionLength))
        ? Number(stored.sessionLength)
        : 60,
      mode: AvailabilityValidator.MODES.includes(stored?.mode) ? stored.mode : 'Online',
      note: typeof stored?.note === 'string' ? stored.note : '',
      timezone: 'Asia/Dhaka',
      updatedAt: stored?.updatedAt ?? null,
    };
  }

  async getUser(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const user = await this.users.findOne({ email });
    if (!user) throw new HttpError(404, 'User not found.');
    return user;
  }

  // GET
  async getAvailability(email) {
    const user = await this.getUser(email);
    return this.normalize(user?.availability);
  }

  // PUT: replaces the whole availability with the cleaned data
  async saveAvailability(email, body) {
    await this.getUser(email); // makes sure the user really exists

    const { errors, data } = AvailabilityValidator.validate(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    const availability = { ...data, updatedAt: new Date() };
    await this.users.updateOne({ email }, { $set: { availability } });
    return this.normalize(availability);
  }

  // DELETE: back to "nothing set"
  async resetAvailability(email) {
    await this.getUser(email);

    const availability = {
      teach: AvailabilityService.emptyDays(),
      learn: AvailabilityService.emptyDays(),
      sessionLength: 60,
      mode: 'Online',
      note: '',
      timezone: 'Asia/Dhaka',
      updatedAt: new Date(),
    };
    await this.users.updateOne({ email }, { $set: { availability } });
    return this.normalize(availability);
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), right after your profile routes)
// =====================================================================
const availabilityService = new AvailabilityService(usersCollection);

// GET /availability/:email  -> my availability (always a complete object)
app.get('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.getAvailability(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// PUT /availability/:email  -> save my availability
app.put('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.saveAvailability(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /availability/:email  -> clear everything
app.delete('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.resetAvailability(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});



// =====================================================================
//  LEARN&SHARE — SESSION REQUEST + MY SESSIONS  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 3 places:
//    PART 1 -> collections: INSIDE run(), next to usersCollection
//    PART 2 -> classes    : ABOVE run()  (next to your other classes)
//    PART 3 -> routes     : INSIDE run(), right AFTER your profile routes
//
//  This code re-uses things you already have:
//    usersCollection, HttpError, getEmail, sendError
//    (HttpError is above run(); getEmail and sendError are inside run()
//     in your profile routes.)
//
//  WHAT IS SAVED
//  -------------
//  Collection "sessions" (one document per session request):
//    id, learnerEmail, learnerName, learnerGender, teacherEmail, teacherName, teacherGender,
//    topic, objectives, date "YYYY-MM-DD", startTime "HH:MM", durationMinutes, mode,
//    requested { date, startTime }   <- what the learner first asked for
//    status    : pending | accepted | rejected | cancelled | completed
//    meeting   : { link, location, note }   <- written by the teacher on accept
//    statusReason, withinAvailability, creditCost (5), creditReward (10), settled,
//    statusHistory [ { status, at, by } ], createdAt, updatedAt
//  Collection "notifications":
//    id, to (email), type, title, message, sessionId, read, createdAt
//  Collection "users" is only READ (students list) and its "credits" field
//  is changed when a session is completed.
//
//  CREDIT RULES (from your requirements)
//    - The learner pays 5 credits, the teacher earns 10 credits.
//    - Credits move only when the teacher marks the session COMPLETED.
//    - While a request is pending/accepted, the learner's 5 credits are
//      "reserved", so the same credits cannot be promised twice.
//
//  TIME: all dates/times are Bangladesh Time (GMT+6).
//
//  OOP / SOLID used here:
//    - SessionValidator          : ONLY checks and cleans data
//    - SessionAction (parent) -> Accept / Reject / Cancel / Complete (children)
//        POLYMORPHISM: the service just calls action.apply(...). Each child
//        knows its own rules, so there is no giant if/else chain.
//    - NotificationService       : ONLY notifications
//    - SessionService            : ONLY database work for sessions
//    - Routes                    : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART 1 — COLLECTIONS  (inside run(), next to usersCollection)
// =====================================================================
const sessionsCollection = db.collection('sessions');
const notificationsCollection = db.collection('notifications');


// =====================================================================
//  PART 2 — CLASSES  (above run())
// =====================================================================
const { randomUUID: makeUuid } = require('crypto'); // unique ids for sessions / notifications

// Makes text safe to use inside a regular expression
const escapeRegexText = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------
// SessionTime: small helpers for dates and times (Bangladesh Time)
// ---------------------------------------------------------------------
class SessionTime {
  // "2026-12-10" + "18:30" -> a real Date (Invalid Date if the text is wrong)
  static toStart(date, time) {
    return new Date(`${date}T${time}:00+06:00`);
  }

  // "18:30" -> 1110 minutes after midnight. null if not a time.
  static toMinutes(time) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof time === 'string' ? time : '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  // Today's date in Bangladesh as "YYYY-MM-DD"
  static todayBD() {
    return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  }

  // "2026-12-10" -> "thu" (same keys as the availability page)
  static dayKey(date) {
    const [y, m, d] = String(date).split('-').map(Number);
    return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  }

  // Do two sessions on the same day overlap?
  static overlaps(startA, durationA, startB, durationB) {
    const a = SessionTime.toMinutes(startA);
    const b = SessionTime.toMinutes(startB);
    if (a === null || b === null) return false;
    return a < b + durationB && b < a + durationA;
  }
}

// ---------------------------------------------------------------------
// SessionValidator: checks what the browser sent and cleans it
// ---------------------------------------------------------------------
class SessionValidator {
  // Must match the lists in SessionRequest.jsx / MySessions.jsx
  static DURATIONS = [30, 45, 60, 90, 120];
  static MODES = ['Online', 'In-person'];
  static CREDIT_COST = 5;     // learner pays
  static CREDIT_REWARD = 10;  // teacher earns
  static MAX_OPEN_REQUESTS = 5; // pending requests one learner may have
  static MAX_DAYS_AHEAD = 60;

  static text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  static cleanEmail(value) {
    const email = SessionValidator.text(value).toLowerCase();
    return email.includes('@') ? email : '';
  }

  // A link is optional, but if it exists it must start with http:// or https://
  static cleanLink(value, label, errors) {
    const link = SessionValidator.text(value);
    if (!link) return '';
    if (link.length > 200 || !/^https?:\/\/\S+$/i.test(link)) {
      errors.push(`${label} must start with http:// or https://`);
      return '';
    }
    return link;
  }

  // Checks date + time + duration (shared by "request" and "accept")
  static checkSchedule({ date, startTime, durationMinutes }, errors, minMinutesFromNow) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      errors.push('Please choose a valid date.');
      return;
    }
    const startMin = SessionTime.toMinutes(startTime);
    if (startMin === null) {
      errors.push('Please choose a valid start time.');
      return;
    }
    if (startMin < 5 * 60 || startMin + durationMinutes > 24 * 60) {
      errors.push('The session must be between 5:00 AM and midnight.');
    }
    if (!SessionValidator.DURATIONS.includes(durationMinutes)) {
      errors.push(`Duration must be one of: ${SessionValidator.DURATIONS.join(', ')} minutes.`);
    }

    const start = SessionTime.toStart(date, startTime);
    if (Number.isNaN(start.getTime())) {
      errors.push('That date does not exist.');
      return;
    }
    if (start.getTime() < Date.now() + minMinutesFromNow * 60 * 1000) {
      errors.push(`Choose a time at least ${minMinutesFromNow} minutes from now.`);
    }
    if (start.getTime() > Date.now() + SessionValidator.MAX_DAYS_AHEAD * 24 * 3600 * 1000) {
      errors.push(`You can plan at most ${SessionValidator.MAX_DAYS_AHEAD} days ahead.`);
    }
  }

  // The learner's new request
  static validateRequest(body = {}) {
    const errors = [];
    const teacherEmail = SessionValidator.cleanEmail(body?.teacherEmail);
    const topic = SessionValidator.text(body?.topic);
    const objectives = SessionValidator.text(body?.objectives);
    const date = SessionValidator.text(body?.date);
    const startTime = SessionValidator.text(body?.startTime);
    const durationMinutes = Number(body?.durationMinutes ?? 60);
    const mode = SessionValidator.text(body?.mode) || 'Online';

    if (!teacherEmail) errors.push('Please choose a student to learn from.');
    if (topic.length < 2 || topic.length > 60) errors.push('Topic must be 2 to 60 characters.');
    if (objectives.length < 10 || objectives.length > 500) errors.push('Learning objectives must be 10 to 500 characters.');
    if (!SessionValidator.MODES.includes(mode)) errors.push('Mode must be Online or In-person.');
    SessionValidator.checkSchedule({ date, startTime, durationMinutes }, errors, 30);

    return { errors, data: { teacherEmail, topic, objectives, date, startTime, durationMinutes, mode } };
  }

  // The teacher accepts: can keep or change the schedule, MUST give meeting info
  static validateAccept(body = {}, session) {
    const errors = [];
    const date = SessionValidator.text(body?.date) || session.date;
    const startTime = SessionValidator.text(body?.startTime) || session.startTime;
    const durationMinutes = Number(body?.durationMinutes ?? session.durationMinutes);

    SessionValidator.checkSchedule({ date, startTime, durationMinutes }, errors, 5);

    const link = SessionValidator.cleanLink(body?.meetingLink, 'Meeting link', errors);
    const location = SessionValidator.text(body?.meetingLocation);
    const note = SessionValidator.text(body?.meetingNote);
    if (location.length > 120) errors.push('Meeting place can be at most 120 characters.');
    if (note.length > 200) errors.push('Meeting note can be at most 200 characters.');
    if (!link && !location) errors.push('Add a meeting link (online) or a meeting place (in-person).');

    return { errors, data: { date, startTime, durationMinutes, meeting: { link, location, note } } };
  }

  // Decline / cancel reason (optional)
  static validateReason(body = {}) {
    const reason = SessionValidator.text(body?.reason);
    const errors = reason.length > 200 ? ['Reason can be at most 200 characters.'] : [];
    return { errors, data: { reason } };
  }
}

// ---------------------------------------------------------------------
// NotificationService: creates and reads notifications
// ---------------------------------------------------------------------
class NotificationService {
  constructor(notificationsCollection) {
    this.notifications = notificationsCollection;
  }

  // Saves one notification for one person
  async notify(to, { type, title, message, sessionId }) {
    if (!to) return;
    await this.notifications.insertOne({
      id: makeUuid(),
      to,
      type,
      title,
      message,
      sessionId: sessionId ?? null,
      read: false,
      createdAt: new Date(),
    });
  }

  // Latest notifications + how many are unread
  async list(email, limit = 30) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const items = await this.notifications.find({ to: email }).sort({ createdAt: -1 }).limit(limit).toArray();
    const unreadCount = await this.notifications.countDocuments({ to: email, read: false });
    return { items, unreadCount };
  }

  async markRead(email, notificationId) {
    await this.notifications.updateOne({ to: email, id: notificationId }, { $set: { read: true } });
    return this.list(email);
  }

  async markAllRead(email) {
    await this.notifications.updateMany({ to: email, read: false }, { $set: { read: true } });
    return this.list(email);
  }
}

// ---------------------------------------------------------------------
// SessionAction (PARENT): one thing that can happen to a session.
// Children: AcceptAction, RejectAction, CancelAction, CompleteAction.
// ---------------------------------------------------------------------
class SessionAction {
  // actorRole = "teacher" | "learner" | "either"
  constructor({ name, allowedStatuses, actorRole }) {
    this.name = name;
    this.allowedStatuses = allowedStatuses;
    this.actorRole = actorRole;
  }

  // Is this person allowed to do this action?
  checkActor(session, actorEmail) {
    const isTeacher = session.teacherEmail === actorEmail;
    const isLearner = session.learnerEmail === actorEmail;
    if (!isTeacher && !isLearner) throw new HttpError(403, 'This is not your session.');
    if (this.actorRole === 'teacher' && !isTeacher) throw new HttpError(403, 'Only the teacher can do this.');
    if (this.actorRole === 'learner' && !isLearner) throw new HttpError(403, 'Only the learner can do this.');
  }

  // Can this action happen in the session's current status?
  checkStatus(session) {
    if (!this.allowedStatuses.includes(session.status)) {
      throw new HttpError(409, `This session is already ${session.status}.`);
    }
  }

  // Children must write this. It returns:
  //   { status, set: {...extra fields}, notify: [{ to, type, title, message }], afterSave?: async () => {} }
  async apply() {
    throw new Error('apply() must be written in the child class.');
  }
}

// TEACHER accepts: confirms schedule + adds meeting info
class AcceptAction extends SessionAction {
  constructor() {
    super({ name: 'accept', allowedStatuses: ['pending'], actorRole: 'teacher' });
  }

  async apply({ session, body, service }) {
    const { errors, data } = SessionValidator.validateAccept(body, session);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    // Neither person may be busy at that time
    for (const who of [session.teacherEmail, session.learnerEmail]) {
      const busy = await service.findConflict(who, data.date, data.startTime, data.durationMinutes, session.id);
      if (busy) {
        throw new HttpError(
          409,
          who === session.teacherEmail
            ? 'You already have another session at that time.'
            : `${session.learnerName} already has another session at that time.`
        );
      }
    }

    const changed = data.date !== session.date || data.startTime !== session.startTime;
    return {
      status: 'accepted',
      set: {
        date: data.date,
        startTime: data.startTime,
        durationMinutes: data.durationMinutes,
        meeting: data.meeting,
        statusReason: '',
        respondedAt: new Date(),
      },
      notify: [
        {
          to: session.learnerEmail,
          type: 'session_accepted',
          title: 'Session accepted',
          message: `${session.teacherName} accepted your "${session.topic}" session${changed ? ' (with a new time)' : ''}. Open it to see the schedule and meeting details.`,
        },
      ],
    };
  }
}

// TEACHER declines
class RejectAction extends SessionAction {
  constructor() {
    super({ name: 'reject', allowedStatuses: ['pending'], actorRole: 'teacher' });
  }

  async apply({ session, body }) {
    const { errors, data } = SessionValidator.validateReason(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    return {
      status: 'rejected',
      set: { statusReason: data.reason, respondedAt: new Date() },
      notify: [
        {
          to: session.learnerEmail,
          type: 'session_rejected',
          title: 'Session declined',
          message: `${session.teacherName} could not accept your "${session.topic}" request.${data.reason ? ` Reason: ${data.reason}` : ''}`,
        },
      ],
    };
  }
}

// EITHER person cancels (while pending or accepted)
class CancelAction extends SessionAction {
  constructor() {
    super({ name: 'cancel', allowedStatuses: ['pending', 'accepted'], actorRole: 'either' });
  }

  async apply({ session, actorEmail, actorName, body }) {
    const { errors, data } = SessionValidator.validateReason(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    const otherEmail = actorEmail === session.teacherEmail ? session.learnerEmail : session.teacherEmail;
    return {
      status: 'cancelled',
      set: { statusReason: data.reason, cancelledAt: new Date() },
      notify: [
        {
          to: otherEmail,
          type: 'session_cancelled',
          title: 'Session cancelled',
          message: `${actorName} cancelled the "${session.topic}" session.${data.reason ? ` Reason: ${data.reason}` : ''}`,
        },
      ],
    };
  }
}

// TEACHER marks it done -> credits move (learner -5, teacher +10)
class CompleteAction extends SessionAction {
  constructor() {
    super({ name: 'complete', allowedStatuses: ['accepted'], actorRole: 'teacher' });
  }

  async apply({ session, service }) {
    // Only after the session has started
    if (SessionTime.toStart(session.date, session.startTime).getTime() > Date.now()) {
      throw new HttpError(400, 'You can mark a session as completed after it starts.');
    }

    return {
      status: 'completed',
      set: { completedAt: new Date(), settled: true },
      // Runs AFTER the status was saved. If it fails, the status is rolled back.
      afterSave: () => service.transferCredits(session),
      notify: [
        {
          to: session.learnerEmail,
          type: 'session_completed',
          title: 'Session completed',
          message: `Your "${session.topic}" session with ${session.teacherName} is complete. ${session.creditCost} credits were used.`,
        },
        {
          to: session.teacherEmail,
          type: 'session_completed',
          title: 'Session completed',
          message: `You earned ${session.creditReward} credits for teaching "${session.topic}" to ${session.learnerName}.`,
        },
      ],
    };
  }
}

// One ready-made object per action (the URL says which one to use)
const SESSION_ACTIONS = {
  accept: new AcceptAction(),
  reject: new RejectAction(),
  cancel: new CancelAction(),
  complete: new CompleteAction(),
};

// ---------------------------------------------------------------------
// SessionService: all database work for sessions
// ---------------------------------------------------------------------
class SessionService {
  constructor(usersCollection, sessionsCollection, notificationService) {
    this.users = usersCollection;
    this.sessions = sessionsCollection;
    this.notifier = notificationService;
  }

  async getUser(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const user = await this.users.findOne({ email });
    if (!user) throw new HttpError(404, 'User not found.');
    return user;
  }

  // ---------- helpers ----------

  // Adds easy-to-use fields for the pages
  decorate(session, myEmail) {
    const start = SessionTime.toStart(session.date, session.startTime);
    const end = new Date(start.getTime() + (session.durationMinutes ?? 60) * 60000);
    return {
      ...session,
      _id: undefined, // the pages use "id"
      myRole: session.teacherEmail === myEmail ? 'teacher' : 'learner',
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      isPast: start.getTime() < Date.now(),
      canComplete: session.status === 'accepted' && start.getTime() <= Date.now(),
    };
  }

  // credits: balance, reserved (promised to open sessions) and available
  async creditSummary(user) {
    const open = await this.sessions.countDocuments({
      learnerEmail: user.email,
      status: { $in: ['pending', 'accepted'] },
    });
    const balance = Number(user?.credits ?? 0);
    const reserved = open * SessionValidator.CREDIT_COST;
    return { balance, reserved, available: balance - reserved };
  }

  // Is this person busy (accepted session) at that time?
  async findConflict(email, date, startTime, durationMinutes, excludeId = null) {
    const sameDay = await this.sessions
      .find({ date, status: 'accepted', $or: [{ teacherEmail: email }, { learnerEmail: email }] })
      .toArray();
    return sameDay.some(
      (s) => s.id !== excludeId && SessionTime.overlaps(startTime, durationMinutes, s.startTime, s.durationMinutes)
    );
  }

  // Does the time fit inside one of the teacher's saved "teach" windows?
  fitsAvailability(teacher, date, startTime, durationMinutes) {
    const windows = teacher?.availability?.teach?.[SessionTime.dayKey(date)] ?? [];
    const start = SessionTime.toMinutes(startTime);
    return windows.some((w) => {
      const from = SessionTime.toMinutes(w?.start);
      const to = SessionTime.toMinutes(w?.end);
      return from !== null && to !== null && from <= start && to >= start + durationMinutes;
    });
  }

  // Moves credits: learner -cost, teacher +reward (safe against going below zero)
  async transferCredits(session) {
    const debit = await this.users.updateOne(
      { email: session.learnerEmail, credits: { $gte: session.creditCost } },
      { $inc: { credits: -session.creditCost } }
    );
    if (debit.matchedCount === 0) {
      throw new HttpError(409, 'The learner does not have enough credits to complete this session.');
    }
    try {
      await this.users.updateOne({ email: session.teacherEmail }, { $inc: { credits: session.creditReward } });
    } catch (error) {
      // Give the learner's credits back, then report the problem
      await this.users.updateOne({ email: session.learnerEmail }, { $inc: { credits: session.creditCost } });
      throw error;
    }
  }

  // Shapes a user document for the "choose a student" screen
  shapeStudent(doc, myLearnNames, full = false) {
    const mine = myLearnNames.map((n) => n.toLowerCase());
    const teaches = Array.isArray(doc?.skillsToTeach) ? doc.skillsToTeach : [];
    return {
      email: doc.email,
      name: doc?.name ?? 'Student',
      gender: doc?.gender ?? '',
      university: doc?.university ?? '',
      department: doc?.department ?? '',
      headline: doc?.headline ?? '',
      skillsToTeach: teaches,
      matchedSkills: teaches.filter((s) => mine.includes(String(s).toLowerCase())),
      teachAvailability: doc?.availability?.teach ?? {},
      preferredMode: doc?.availability?.mode ?? 'Online',
      ...(full ? { bio: doc?.bio ?? '', location: doc?.location ?? '' } : {}),
    };
  }

  // ---------- students (only registered users from "users") ----------

  async listStudents(email, query = {}) {
    const me = await this.getUser(email);
    const myLearn = Array.isArray(me?.skillsToLearn) ? me.skillsToLearn : [];

    const filter = { email: { $ne: email }, role: 'user', status: { $ne: 'suspended' } };
    const q = SessionValidator.text(query?.q).slice(0, 40);
    if (q) {
      const rx = new RegExp(escapeRegexText(q), 'i');
      filter.$or = [{ name: rx }, { university: rx }, { department: rx }, { skillsToTeach: rx }];
    }

    const docs = await this.users
      .find(filter, {
        projection: {
          email: 1, name: 1, gender: 1, university: 1, department: 1, headline: 1,
          skillsToTeach: 1, 'availability.teach': 1, 'availability.mode': 1,
        },
      })
      .limit(60)
      .toArray();

    return docs
      .map((doc) => this.shapeStudent(doc, myLearn))
      .sort((a, b) => b.matchedSkills.length - a.matchedSkills.length || a.name.localeCompare(b.name))
      .slice(0, 30);
  }

  async getStudent(email, studentEmail) {
    const me = await this.getUser(email);
    const target = SessionValidator.cleanEmail(studentEmail);
    const doc = target ? await this.users.findOne({ email: target }) : null;

    if (!doc || target === email || doc.role !== 'user' || doc.status === 'suspended') {
      throw new HttpError(404, 'Student not found.');
    }
    return this.shapeStudent(doc, Array.isArray(me?.skillsToLearn) ? me.skillsToLearn : [], true);
  }

  // ---------- sessions ----------

  // The learner sends a request
  async createRequest(email, body) {
    const learner = await this.getUser(email);
    const { errors, data } = SessionValidator.validateRequest(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    if (data.teacherEmail === email) throw new HttpError(400, 'You cannot request a session with yourself.');
    const teacher = await this.users.findOne({ email: data.teacherEmail });
    if (!teacher || teacher.role !== 'user' || teacher.status === 'suspended') {
      throw new HttpError(404, 'That student is not available.');
    }

    // Enough credits? (credits already promised to other open sessions do not count)
    const credits = await this.creditSummary(learner);
    if (credits.available < SessionValidator.CREDIT_COST) {
      throw new HttpError(
        400,
        `You need ${SessionValidator.CREDIT_COST} available credits for a session (you have ${Math.max(credits.available, 0)}). You can request more credits from your profile.`
      );
    }

    // Not too many waiting requests
    const pendingCount = await this.sessions.countDocuments({ learnerEmail: email, status: 'pending' });
    if (pendingCount >= SessionValidator.MAX_OPEN_REQUESTS) {
      throw new HttpError(400, `You can have at most ${SessionValidator.MAX_OPEN_REQUESTS} pending requests at a time.`);
    }

    // Same request twice?
    const duplicate = await this.sessions.findOne({
      learnerEmail: email,
      teacherEmail: data.teacherEmail,
      date: data.date,
      startTime: data.startTime,
      status: { $in: ['pending', 'accepted'] },
    });
    if (duplicate) throw new HttpError(409, 'You already requested this student at that time.');

    // The learner must be free at that time
    if (await this.findConflict(email, data.date, data.startTime, data.durationMinutes)) {
      throw new HttpError(409, 'You already have an accepted session at that time.');
    }

    const now = new Date();
    const session = {
      id: makeUuid(),
      learnerEmail: email,
      learnerName: learner?.name ?? 'Student',
      learnerGender: learner?.gender ?? '',
      teacherEmail: data.teacherEmail,
      teacherName: teacher?.name ?? 'Student',
      teacherGender: teacher?.gender ?? '',
      topic: data.topic,
      objectives: data.objectives,
      date: data.date,
      startTime: data.startTime,
      durationMinutes: data.durationMinutes,
      mode: data.mode,
      requested: { date: data.date, startTime: data.startTime },
      status: 'pending',
      meeting: null,
      statusReason: '',
      withinAvailability: this.fitsAvailability(teacher, data.date, data.startTime, data.durationMinutes),
      creditCost: SessionValidator.CREDIT_COST,
      creditReward: SessionValidator.CREDIT_REWARD,
      settled: false,
      statusHistory: [{ status: 'pending', at: now, by: email }],
      createdAt: now,
      updatedAt: now,
    };
    await this.sessions.insertOne(session);

    // Tell the teacher
    await this.notifier.notify(data.teacherEmail, {
      type: 'session_requested',
      title: 'New session request',
      message: `${session.learnerName} wants to learn "${session.topic}" on ${session.date} at ${session.startTime}.`,
      sessionId: session.id,
    });

    return this.decorate(session, email);
  }

  // All sessions where I am the learner OR the teacher
  async listMine(email) {
    const user = await this.getUser(email);
    const docs = await this.sessions
      .find({ $or: [{ learnerEmail: email }, { teacherEmail: email }] })
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    return {
      sessions: docs.map((s) => this.decorate(s, email)),
      credits: await this.creditSummary(user),
    };
  }

  async getOne(email, sessionId) {
    await this.getUser(email);
    const session = await this.sessions.findOne({ id: sessionId });
    if (!session || (session.learnerEmail !== email && session.teacherEmail !== email)) {
      throw new HttpError(404, 'Session not found.');
    }
    return this.decorate(session, email);
  }

  // accept / reject / cancel / complete — ONE method for all four (polymorphism)
  async performAction(email, sessionId, actionName, body) {
    const action = SESSION_ACTIONS[actionName];
    if (!action) throw new HttpError(404, 'Unknown action.');

    const actor = await this.getUser(email);
    const session = await this.sessions.findOne({ id: sessionId });
    if (!session || (session.learnerEmail !== email && session.teacherEmail !== email)) {
      throw new HttpError(404, 'Session not found.');
    }

    action.checkActor(session, email);
    action.checkStatus(session);
    const previousStatus = session.status; // remembered, in case we must undo

    const result = await action.apply({
      session,
      actorEmail: email,
      actorName: actor?.name ?? 'A student',
      body,
      service: this,
    });

    // Save the new status ONLY if nobody changed it meanwhile
    const now = new Date();
    const saved = await this.sessions.updateOne(
      { id: sessionId, status: previousStatus },
      {
        $set: { ...result.set, status: result.status, updatedAt: now },
        $push: { statusHistory: { status: result.status, at: now, by: email } },
      }
    );
    if (saved.matchedCount === 0) {
      throw new HttpError(409, 'This session was just updated. Please refresh and try again.');
    }

    // Extra work after saving (for example moving credits). Undo the status if it fails.
    if (result.afterSave) {
      try {
        await result.afterSave();
      } catch (error) {
        await this.sessions.updateOne(
          { id: sessionId },
          { $set: { status: previousStatus, updatedAt: new Date() }, $pop: { statusHistory: 1 } }
        );
        throw error;
      }
    }

    // Tell the other person (or both)
    for (const note of result.notify ?? []) {
      await this.notifier.notify(note.to, { ...note, sessionId });
    }

    return this.getOne(email, sessionId);
  }
}


// =====================================================================
//  PART 3 — ROUTES  (inside run(), right after your profile routes)
// =====================================================================
const notificationService = new NotificationService(notificationsCollection);
const sessionService = new SessionService(usersCollection, sessionsCollection, notificationService);

// ---------- Students (Session Request page: "choose a student") ----------

// GET /session-students/:email?q=react  -> registered students (search is optional)
app.get('/session-students/:email', async (req, res) => {
  try {
    res.send(await sessionService.listStudents(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /session-students/:email/:studentEmail  -> one student (for the request form)
app.get('/session-students/:email/:studentEmail', async (req, res) => {
  try {
    res.send(await sessionService.getStudent(getEmail(req), req?.params?.studentEmail));
  } catch (error) {
    sendError(res, error);
  }
});

// ---------- Sessions ----------

// POST /sessions/:email  -> send a session request (I am the learner)
app.post('/sessions/:email', async (req, res) => {
  try {
    res.status(201).send(await sessionService.createRequest(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /sessions/:email  -> all my sessions { sessions, credits }
app.get('/sessions/:email', async (req, res) => {
  try {
    res.send(await sessionService.listMine(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /sessions/:email/:sessionId  -> one session (status, schedule, meeting info)
app.get('/sessions/:email/:sessionId', async (req, res) => {
  try {
    res.send(await sessionService.getOne(getEmail(req), req?.params?.sessionId));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /sessions/:email/:sessionId/:action   (action = accept | reject | cancel | complete)
app.patch('/sessions/:email/:sessionId/:action', async (req, res) => {
  try {
    res.send(
      await sessionService.performAction(getEmail(req), req?.params?.sessionId, req?.params?.action, req?.body)
    );
  } catch (error) {
    sendError(res, error);
  }
});

// ---------- Notifications ----------

// GET /notifications/:email  -> { items, unreadCount }
app.get('/notifications/:email', async (req, res) => {
  try {
    res.send(await notificationService.list(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /notifications/:email/read-all  -> mark everything as read
app.patch('/notifications/:email/read-all', async (req, res) => {
  try {
    res.send(await notificationService.markAllRead(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /notifications/:email/:notificationId/read  -> mark one as read
app.patch('/notifications/:email/:notificationId/read', async (req, res) => {
  try {
    res.send(await notificationService.markRead(getEmail(req), req?.params?.notificationId));
  } catch (error) {
    sendError(res, error);
  }
});




// =====================================================================
//  LEARN&SHARE — EXPLORE SKILLS PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> classes: ABOVE run()   (next to your other classes)
//    PART B -> routes : INSIDE run(), anywhere after usersCollection
//
//  This code re-uses things you already have: usersCollection, sendError
//  (sendError is defined inside run() in your profile routes).
//
//  NO LOGIN NEEDED: Explore Skills is a PUBLIC page, so these two routes
//  do not use an email in the URL. They only READ the "users" collection.
//
//  WHERE THE DATA COMES FROM (the student's document in "users"):
//    skillsToTeach [ "React", "Guitar" ]      <- what they can teach
//    skillsToLearn [ "Spanish" ]              <- what they want to learn
//    name, gender, university, department, headline, location
//    availability.teach { sat: [...], ... }   <- from the Availability page
//
//  CATEGORIES: skills are saved as plain names, so the server works out
//  the category from the NAME ("Python" -> Programming, "Guitar" -> Music).
//  To teach it a new word, add it to SkillCategorizer.RULES below.
//
//  PRIVACY: emails are NEVER sent to visitors. If the page passes
//  ?viewer=<email of a registered student>, the server adds each
//  student's email so the logged-in person can start a session request.
//
//  OOP / SOLID used here:
//    - SkillCategorizer : ONLY decides the category of a skill name
//    - ExploreService   : ONLY reads data and shapes it for the page
//    - Routes           : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASSES  (above run())
// =====================================================================

// ---------------------------------------------------------------------
// SkillCategorizer: "Python" -> "Programming"
// The FIRST rule that matches wins, so the order matters.
// ---------------------------------------------------------------------
class SkillCategorizer {
  // Must match the list in ExploreSkills.jsx
  static CATEGORIES = [
    'Programming', 'Design', 'Languages', 'Music', 'Academics',
    'Business', 'Photography & Video', 'Data & Excel', 'Communication', 'Other',
  ];

  static RULES = [
    { category: 'Data & Excel', words: ['excel', 'spreadsheet', 'google sheets', 'power bi', 'tableau', 'data analysis', 'data analytics', 'data science', 'statistics', 'data visualization', 'pivot'] },
    { category: 'Photography & Video', words: ['photography', 'photo', 'video editing', 'videography', 'premiere', 'after effects', 'lightroom', 'cinematography', 'filmmaking', 'camera', 'video'] },
    { category: 'Design', words: ['graphic design', 'design', 'ui', 'ux', 'figma', 'photoshop', 'illustrator', 'canva', 'logo', 'drawing', 'sketching', 'animation', '3d', 'blender', 'typography', 'branding'] },
    { category: 'Languages', words: ['english', 'ielts', 'toefl', 'bangla', 'bengali', 'spanish', 'french', 'german', 'arabic', 'hindi', 'japanese', 'korean', 'chinese', 'mandarin', 'urdu', 'italian', 'russian', 'language'] },
    { category: 'Music', words: ['guitar', 'piano', 'violin', 'singing', 'music', 'drums', 'flute', 'harmonium', 'tabla', 'ukulele', 'vocal', 'song', 'keyboard'] },
    { category: 'Business', words: ['marketing', 'business', 'finance', 'accounting', 'entrepreneurship', 'startup', 'sales', 'management', 'seo', 'economics', 'investment', 'stock', 'freelancing'] },
    { category: 'Communication', words: ['public speaking', 'presentation', 'communication', 'writing', 'copywriting', 'debate', 'negotiation', 'leadership', 'interview', 'resume', 'cv'] },
    { category: 'Academics', words: ['math', 'maths', 'mathematics', 'physics', 'chemistry', 'biology', 'calculus', 'algebra', 'geometry', 'ssc', 'hsc', 'admission', 'thesis', 'research', 'science', 'history', 'geography', 'gre', 'gmat', 'sat', 'study', 'tutoring'] },
    { category: 'Programming', words: ['react', 'python', 'javascript', 'java', 'c++', 'c#', 'html', 'css', 'node', 'express', 'mongodb', 'sql', 'coding', 'programming', 'web development', 'development', 'django', 'flask', 'php', 'typescript', 'git', 'linux', 'android', 'flutter', 'kotlin', 'swift', 'algorithm', 'data structure', 'machine learning', 'ai', 'software', 'next.js', 'tailwind'] },
  ];

  // Ready-made regular expressions (built once, the first time they are needed)
  static compiled = null;
  static escape(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  static compile() {
    SkillCategorizer.compiled = SkillCategorizer.RULES.map((rule) => ({
      category: rule.category,
      // the word must stand alone: "ui" matches "UI/UX" but not "guitar"
      rx: new RegExp(`(^|[^a-z0-9])(${rule.words.map(SkillCategorizer.escape).join('|')})([^a-z0-9]|$)`),
    }));
  }

  static categoryOf(name) {
    if (!SkillCategorizer.compiled) SkillCategorizer.compile();
    const key = String(name ?? '').trim().toLowerCase();
    if (!key) return 'Other';
    const rule = SkillCategorizer.compiled.find((r) => r.rx.test(key));
    return rule ? rule.category : 'Other';
  }
}

// ---------------------------------------------------------------------
// ExploreService: reads the "users" collection and shapes the answers
// ---------------------------------------------------------------------
class ExploreService {
  // Only real, active students (no admins, no suspended accounts)
  static BASE_FILTER = { role: 'user', status: { $ne: 'suspended' } };
  static MAX_USERS = 1500; // safety limit for one request
  static MAX_SKILLS = 120;

  constructor(usersCollection) {
    this.users = usersCollection;
  }

  static text(value, max = 60) {
    return (typeof value === 'string' ? value.trim() : '').slice(0, max);
  }

  // A clean list of skill names from a user (no empty or duplicate names)
  static skillList(value) {
    const seen = new Set();
    const list = [];
    for (const item of Array.isArray(value) ? value : []) {
      const name = typeof item === 'string' ? item.trim() : '';
      if (name && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        list.push(name);
      }
    }
    return list;
  }

  async loadUsers(extraFilter, projection) {
    return this.users
      .find({ ...ExploreService.BASE_FILTER, ...extraFilter }, { projection })
      .limit(ExploreService.MAX_USERS)
      .toArray();
  }

  // ---------- 1) the skill "universe" ----------
  // Returns { stats, categories, skills } for the search box + category chips
  async overview(query = {}) {
    const q = ExploreService.text(query?.q, 40).toLowerCase();
    const category = ExploreService.text(query?.category, 30);

    const users = await this.loadUsers({}, { name: 1, gender: 1, skillsToTeach: 1, skillsToLearn: 1 });

    // Count teachers and learners for every skill (case-insensitive)
    const map = new Map();
    const entryFor = (name) => {
      const key = name.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name, category: SkillCategorizer.categoryOf(name), teachers: 0, learners: 0, sampleTeachers: [] });
      }
      return map.get(key);
    };

    let teacherCount = 0;
    let learnerCount = 0;
    for (const user of users) {
      const teach = ExploreService.skillList(user?.skillsToTeach);
      const learn = ExploreService.skillList(user?.skillsToLearn);
      if (teach.length > 0) teacherCount += 1;
      if (learn.length > 0) learnerCount += 1;

      for (const name of teach) {
        const entry = entryFor(name);
        entry.teachers += 1;
        if (entry.sampleTeachers.length < 4) {
          entry.sampleTeachers.push({ name: user?.name ?? 'Student', gender: user?.gender ?? '' });
        }
      }
      for (const name of learn) entryFor(name).learners += 1;
    }

    const all = [...map.values()];
    const stats = { students: users.length, skills: all.length, teachers: teacherCount, learners: learnerCount };

    // The search narrows the skills; the category chips count what is left
    const searched = q ? all.filter((s) => s.name.toLowerCase().includes(q)) : all;
    const counts = {};
    searched.forEach((s) => {
      counts[s.category] = (counts[s.category] ?? 0) + 1;
    });
    const categories = SkillCategorizer.CATEGORIES.map((name) => ({ name, count: counts[name] ?? 0 })).filter((c) => c.count > 0);

    const skills = (category && category !== 'All' ? searched.filter((s) => s.category === category) : searched)
      .sort((a, b) => b.teachers + b.learners - (a.teachers + a.learners) || a.name.localeCompare(b.name))
      .slice(0, ExploreService.MAX_SKILLS);

    return { stats, categories, total: searched.length, skills };
  }

  // ---------- 2) students ----------
  // query: skill, type (teach|learn), q, category, page, limit, viewer
  async students(query = {}) {
    const skill = ExploreService.text(query?.skill, 40);
    const type = query?.type === 'learn' ? 'learn' : 'teach';
    const q = ExploreService.text(query?.q, 40);
    const category = ExploreService.text(query?.category, 30);
    const limit = Math.min(Math.max(parseInt(query?.limit, 10) || 12, 1), 24);
    const page = Math.max(parseInt(query?.page, 10) || 1, 1);

    // 1) Database filter: a specific skill, or the search text
    const field = type === 'learn' ? 'skillsToLearn' : 'skillsToTeach';
    const filter = {};
    if (skill) {
      filter[field] = new RegExp(`^${SkillCategorizer.escape(skill)}$`, 'i');
    } else if (q) {
      const rx = new RegExp(SkillCategorizer.escape(q), 'i');
      filter.$or = [{ name: rx }, { university: rx }, { department: rx }, { skillsToTeach: rx }, { skillsToLearn: rx }];
    }

    let docs = await this.loadUsers(filter, {
      email: 1, name: 1, gender: 1, university: 1, department: 1, headline: 1, location: 1,
      skillsToTeach: 1, skillsToLearn: 1, 'availability.teach': 1, 'availability.mode': 1,
    });

    // 2) Category filter (the category is worked out from the skill names)
    if (!skill && category && category !== 'All') {
      docs = docs.filter((d) =>
        [...ExploreService.skillList(d?.skillsToTeach), ...ExploreService.skillList(d?.skillsToLearn)].some(
          (s) => SkillCategorizer.categoryOf(s) === category
        )
      );
    }

    // 3) Who is looking? (a registered student gets emails + "matches your goals")
    const viewerEmail = ExploreService.text(query?.viewer, 120).toLowerCase();
    const viewer = viewerEmail.includes('@')
      ? await this.users.findOne({ email: viewerEmail, ...ExploreService.BASE_FILTER })
      : null;
    const myGoals = ExploreService.skillList(viewer?.skillsToLearn).map((s) => s.toLowerCase());
    if (viewer) docs = docs.filter((d) => d?.email !== viewerEmail);

    // 4) Shape, sort and cut one page
    const shaped = docs
      .map((doc) => this.shapeStudent(doc, myGoals, Boolean(viewer)))
      .sort(
        (a, b) =>
          b.matchedSkills.length - a.matchedSkills.length ||
          b.skillsToTeach.length + b.skillsToLearn.length - (a.skillsToTeach.length + a.skillsToLearn.length) ||
          a.name.localeCompare(b.name)
      );

    const total = shaped.length;
    const start = (page - 1) * limit;
    return { students: shaped.slice(start, start + limit), total, page, hasMore: start + limit < total };
  }

  // The public shape of a student (NO email unless the viewer is a registered student)
  shapeStudent(doc, myGoals, includeEmail) {
    const teach = ExploreService.skillList(doc?.skillsToTeach);
    const learn = ExploreService.skillList(doc?.skillsToLearn);
    const days = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'].filter(
      (d) => Array.isArray(doc?.availability?.teach?.[d]) && doc.availability.teach[d].length > 0
    );

    return {
      id: String(doc?._id ?? doc?.email),
      name: doc?.name ?? 'Student',
      gender: doc?.gender ?? '',
      university: doc?.university ?? '',
      department: doc?.department ?? '',
      headline: doc?.headline ?? '',
      location: doc?.location ?? '',
      skillsToTeach: teach.slice(0, 8),
      skillsToLearn: learn.slice(0, 8),
      teachDays: days,
      preferredMode: doc?.availability?.mode ?? 'Online',
      matchedSkills: teach.filter((s) => myGoals.includes(s.toLowerCase())),
      ...(includeEmail ? { email: doc?.email } : {}),
    };
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), after usersCollection)
// =====================================================================
const exploreService = new ExploreService(usersCollection);

// GET /explore/skills?q=react&category=Programming
//   -> { stats, categories, total, skills }
app.get('/explore/skills', async (req, res) => {
  try {
    res.send(await exploreService.overview(req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /explore/students?skill=React&type=teach&page=1&viewer=me@x.edu
//   (or ?q=dhaka&category=Music)  -> { students, total, page, hasMore }
app.get('/explore/students', async (req, res) => {
  try {
    res.send(await exploreService.students(req?.query));
  } catch (error) {
    sendError(res, error);
  }
});


// =====================================================================
//  LEARN&SHARE — WALLET PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> class : ABOVE run()  (next to your other classes)
//    PART B -> route : INSIDE run(), right AFTER your sessions routes
//
//  Needs things you already have:
//    usersCollection, sessionsCollection, creditRequestsCollection,
//    HttpError, getEmail, sendError
//  (sessionsCollection comes from sessions.backend.js,
//   creditRequestsCollection from the profile page backend.)
//
//  ONE route:  GET /wallet/:email   -> everything the Wallet page shows.
//  Requesting credits uses the route you already have: POST /credit-requests
//
//  HOW THE NUMBERS ARE WORKED OUT (nothing new is saved!)
//    balance          = users.credits                       (the real number)
//    reserved         = 5 x (my pending + accepted sessions as LEARNER)
//    available        = balance - reserved
//    pendingEarnings  = 10 x (my accepted sessions as TEACHER)
//    transactions     = built from:
//        - completed sessions   (teacher +10, learner -5)
//        - approved credit requests (+amount, given by the admin)
//        - the starting credits ("Welcome credits"), worked out as
//          balance - (everything above)  -> so the list always adds up
//    monthly          = earned / spent for the last 6 months
//
//  FOR YOUR FUTURE ADMIN "CREDIT REQUESTS" PAGE:
//    when the admin approves a request, please do all 3 of these:
//      1) creditRequests: set status "approved" and respondedAt = new Date()
//      2) users:          $inc { credits: amount }
//      3) (optional)      create a notification for the student
//    The wallet will then show it as "Credits from admin".
//
//  NOTE: this code never uses HTTP 401 / 403 for normal problems, because
//  your useAxiosSecure logs the user out on 401 and redirects on 403.
//
//  OOP / SOLID: WalletService has ONE job (read data + do the sums).
//  The route only receives the request and sends the answer.
// =====================================================================


// =====================================================================
//  PART A — CLASS  (above run())
// =====================================================================
class WalletService {
  static MONTHS_SHOWN = 6;
  static COST = 5;     // what a learner pays (fallback)
  static REWARD = 10;  // what a teacher earns (fallback)

  constructor(usersCollection, sessionsCollection, creditRequestsCollection) {
    this.users = usersCollection;
    this.sessions = sessionsCollection;
    this.creditRequests = creditRequestsCollection;
  }

  // "2026-12-10T08:00:00Z" -> "2026-12" in Bangladesh time
  static monthKey(date) {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() + 6 * 3600 * 1000).toISOString().slice(0, 7);
  }

  // The last N months as [{ key: "2026-07", label: "Jul" }, ...] (oldest first)
  static lastMonths(count) {
    const now = new Date(Date.now() + 6 * 3600 * 1000);
    return Array.from({ length: count }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1));
      return {
        key: d.toISOString().slice(0, 7),
        label: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
      };
    });
  }

  async getWallet(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const user = await this.users.findOne({ email });
    if (!user) throw new HttpError(404, 'User not found.');

    const balance = Number(user?.credits ?? 0);

    // 1) My sessions (as learner or teacher) that touch credits
    const sessions = await this.sessions
      .find({
        $or: [{ learnerEmail: email }, { teacherEmail: email }],
        status: { $in: ['pending', 'accepted', 'completed'] },
      })
      .limit(500)
      .toArray();

    // 2) Credits the admin gave me
    const approved = await this.creditRequests.find({ email, status: 'approved' }).limit(200).toArray();

    // ---------- the ledger (list of money movements) ----------
    const rows = [];

    for (const s of sessions) {
      if (s.status !== 'completed') continue;
      const iTeach = s.teacherEmail === email;
      rows.push({
        id: `${s.id}-${iTeach ? 'earned' : 'spent'}`,
        type: iTeach ? 'earned' : 'spent',
        title: iTeach ? `Taught “${s.topic}”` : `Learned “${s.topic}”`,
        description: iTeach ? `Session with ${s.learnerName}` : `Session with ${s.teacherName}`,
        amount: iTeach ? Number(s.creditReward ?? WalletService.REWARD) : -Number(s.creditCost ?? WalletService.COST),
        date: s.completedAt ?? s.updatedAt ?? s.createdAt,
        sessionId: s.id,
      });
    }

    for (const r of approved) {
      rows.push({
        id: `grant-${r.id ?? r._id}`,
        type: 'granted',
        title: 'Credits from admin',
        description: r.reason ? `Request: ${r.reason}` : 'Your credit request was approved',
        amount: Number(r.amount ?? 0),
        date: r.respondedAt ?? r.updatedAt ?? r.createdAt,
        sessionId: null,
      });
    }

    // The credits the student started with = balance - everything else
    const net = rows.reduce((sum, row) => sum + row.amount, 0);
    const opening = balance - net;
    if (opening > 0) {
      rows.push({
        id: 'welcome',
        type: 'bonus',
        title: 'Welcome credits',
        description: 'Starting credits for joining Learn&Share',
        amount: opening,
        date: user?.created_at ?? user?.createdAt ?? new Date(0).toISOString(),
        sessionId: null,
      });
    }

    // Oldest first -> running balance -> then newest first for the page
    rows.sort((a, b) => new Date(a.date) - new Date(b.date));
    let running = opening > 0 ? 0 : opening;
    for (const row of rows) {
      running += row.amount;
      row.balanceAfter = running;
    }
    const transactions = [...rows].reverse().slice(0, 100);

    // ---------- totals ----------
    const sum = (type) => rows.filter((r) => r.type === type).reduce((total, r) => total + Math.abs(r.amount), 0);
    const totals = {
      earned: sum('earned'),
      spent: sum('spent'),
      received: sum('granted'),
      welcome: opening > 0 ? opening : 0,
      sessionsTaught: rows.filter((r) => r.type === 'earned').length,
      sessionsLearned: rows.filter((r) => r.type === 'spent').length,
    };

    // ---------- reserved / available / coming up ----------
    const openAsLearner = sessions.filter((s) => s.learnerEmail === email && ['pending', 'accepted'].includes(s.status));
    const acceptedAsTeacher = sessions.filter((s) => s.teacherEmail === email && s.status === 'accepted');
    const reserved = openAsLearner.reduce((total, s) => total + Number(s.creditCost ?? WalletService.COST), 0);
    const pendingEarnings = acceptedAsTeacher.reduce((total, s) => total + Number(s.creditReward ?? WalletService.REWARD), 0);

    const upcoming = [...openAsLearner, ...acceptedAsTeacher]
      .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i)
      .map((s) => {
        const iTeach = s.teacherEmail === email;
        return {
          id: s.id,
          topic: s.topic,
          date: s.date,
          startTime: s.startTime,
          status: s.status,
          role: iTeach ? 'teacher' : 'learner',
          otherName: iTeach ? s.learnerName : s.teacherName,
          otherGender: iTeach ? s.learnerGender : s.teacherGender,
          amount: iTeach ? Number(s.creditReward ?? WalletService.REWARD) : -Number(s.creditCost ?? WalletService.COST),
        };
      })
      .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`))
      .slice(0, 8);

    // ---------- last 6 months ----------
    const months = WalletService.lastMonths(WalletService.MONTHS_SHOWN).map((m) => ({ ...m, earned: 0, spent: 0 }));
    for (const row of rows) {
      if (row.type !== 'earned' && row.type !== 'spent' && row.type !== 'granted') continue;
      const slot = months.find((m) => m.key === WalletService.monthKey(row.date));
      if (!slot) continue;
      if (row.amount > 0) slot.earned += row.amount; // earned + admin credits count as "in"
      else slot.spent += Math.abs(row.amount);
    }

    // ---------- my credit requests ----------
    const requests = (await this.creditRequests.find({ email }).sort({ createdAt: -1 }).limit(10).toArray()).map((r) => ({
      id: String(r.id ?? r._id),
      amount: r.amount,
      reason: r.reason ?? '',
      status: r.status ?? 'pending',
      createdAt: r.createdAt,
      respondedAt: r.respondedAt ?? null,
    }));

    return {
      name: user?.name ?? 'Student',
      balance,
      reserved,
      available: balance - reserved,
      pendingEarnings,
      totals,
      months,
      transactions,
      upcoming,
      requests,
      rules: { cost: WalletService.COST, reward: WalletService.REWARD },
    };
  }
}


// =====================================================================
//  PART B — ROUTE  (inside run(), after your sessions routes)
// =====================================================================
const walletService = new WalletService(usersCollection, sessionsCollection, creditRequestsCollection);

// GET /wallet/:email  -> balance, totals, months, transactions, upcoming, requests
app.get('/wallet/:email', async (req, res) => {
  try {
    res.send(await walletService.getWallet(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});




// =====================================================================
//  LEARN&SHARE — NOTIFICATIONS PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> class  : ABOVE run(), but BELOW the NotificationService
//                       class from sessions.backend.js (it EXTENDS it,
//                       so it must be written after it)
//    PART B -> routes : INSIDE run(), right AFTER your sessions routes
//
//  Needs things you already have:
//    NotificationService (sessions.backend.js), notificationsCollection,
//    sessionsCollection, HttpError, getEmail, sendError
//
//  WHAT THE PAGE GETS (GET /notification-center/:email):
//    summary : { total, unread, byType, pendingReplies, nextSession }
//    items   : notifications, newest first, each with a "session" snapshot
//              (topic, date, time, status, the other student, meeting info)
//    page, hasMore
//  The notifications themselves are created by the sessions backend when
//  somebody requests, accepts, declines, cancels or completes a session.
//
//  OOP / SOLID used here:
//    - NotificationCenterService EXTENDS NotificationService (inheritance):
//      it re-uses notify() and adds paging, filters, related session info
//      and deleting. It also OVERRIDES markRead / markAllRead to return a
//      smaller answer (polymorphism).
//    - Routes only receive the request and send the answer.
//
//  NOTE: this code never uses HTTP 401 / 403 for normal problems, because
//  your useAxiosSecure logs the user out on 401 and redirects on 403.
// =====================================================================


// =====================================================================
//  PART A — CLASS  (above run(), below NotificationService)
// =====================================================================
class NotificationCenterService extends NotificationService {
  // The kinds of notification the sessions backend creates
  static TYPES = ['session_requested', 'session_accepted', 'session_rejected', 'session_cancelled', 'session_completed'];
  static MAX_PAGE_SIZE = 30;
  static MAX_PAGES = 20;

  constructor(notificationsCollection, sessionsCollection) {
    super(notificationsCollection); // sets this.notifications
    this.sessions = sessionsCollection;
  }

  // "2026-12-10" + "18:30" -> Date (Bangladesh Time)
  static startOf(session) {
    return new Date(`${session?.date}T${session?.startTime}:00+06:00`);
  }

  // How many unread? (small helper used by the answers below)
  async unreadCount(email) {
    return this.notifications.countDocuments({ to: email, read: false });
  }

  // ---- OVERRIDES: the parent returns the whole list, the page only needs the count ----
  async markRead(email, notificationId) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    await this.notifications.updateOne({ to: email, id: notificationId }, { $set: { read: true } });
    return { unreadCount: await this.unreadCount(email) };
  }

  async markAllRead(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    await this.notifications.updateMany({ to: email, read: false }, { $set: { read: true } });
    return { unreadCount: 0 };
  }

  // ---- NEW: delete one / delete all that were read ----
  async remove(email, notificationId) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    await this.notifications.deleteOne({ to: email, id: notificationId });
    return { unreadCount: await this.unreadCount(email) };
  }

  async clearRead(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    await this.notifications.deleteMany({ to: email, read: true });
    return { unreadCount: await this.unreadCount(email) };
  }

  // A short, safe copy of a session to show under a notification
  snapshot(session, email) {
    if (!session) return null;
    const iTeach = session.teacherEmail === email;
    const iLearn = session.learnerEmail === email;
    if (!iTeach && !iLearn) return null; // never show somebody else's session

    return {
      id: session.id,
      topic: session.topic,
      date: session.date,
      startTime: session.startTime,
      durationMinutes: session.durationMinutes,
      mode: session.mode,
      status: session.status,
      myRole: iTeach ? 'teacher' : 'learner',
      otherName: iTeach ? session.learnerName : session.teacherName,
      otherGender: iTeach ? session.learnerGender : session.teacherGender,
      statusReason: session.statusReason ?? '',
      // meeting details only become visible once the session is accepted
      meeting: ['accepted', 'completed'].includes(session.status) ? session.meeting ?? null : null,
      startAt: NotificationCenterService.startOf(session).toISOString(),
    };
  }

  // ---- the main answer for the page ----
  // query: type (one or many, comma separated), unread ("1"), page, limit
  async center(email, query = {}) {
    if (!email) throw new HttpError(400, 'A valid email is required.');

    // 1) Filters (only known types are accepted)
    const types = String(query?.type ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => NotificationCenterService.TYPES.includes(t));
    const onlyUnread = query?.unread === '1' || query?.unread === 'true';
    const limit = Math.min(Math.max(parseInt(query?.limit, 10) || 15, 1), NotificationCenterService.MAX_PAGE_SIZE);
    const page = Math.min(Math.max(parseInt(query?.page, 10) || 1, 1), NotificationCenterService.MAX_PAGES);

    const filter = { to: email };
    if (types.length > 0) filter.type = { $in: types };
    if (onlyUnread) filter.read = false;

    // 2) One page of notifications (we ask for one extra to know if there is a next page)
    const start = (page - 1) * limit;
    const fetched = await this.notifications.find(filter).sort({ createdAt: -1 }).limit(start + limit + 1).toArray();
    const items = fetched.slice(start, start + limit);
    const hasMore = fetched.length > start + limit;

    // 3) Attach the related session to each notification
    const ids = [...new Set(items.map((n) => n.sessionId).filter(Boolean))];
    const sessionDocs = ids.length > 0 ? await this.sessions.find({ id: { $in: ids } }).toArray() : [];
    const byId = new Map(sessionDocs.map((s) => [s.id, s]));

    // 4) Numbers for the chips and the top cards
    const all = await this.notifications.find({ to: email }).limit(1000).toArray();
    const byType = {};
    all.forEach((n) => {
      byType[n.type] = (byType[n.type] ?? 0) + 1;
    });

    const mine = await this.sessions
      .find({ $or: [{ learnerEmail: email }, { teacherEmail: email }], status: { $in: ['pending', 'accepted'] } })
      .limit(300)
      .toArray();
    const now = Date.now();
    const pendingReplies = mine.filter(
      (s) => s.teacherEmail === email && s.status === 'pending' && NotificationCenterService.startOf(s).getTime() > now
    ).length;
    const next = mine
      .filter((s) => s.status === 'accepted' && NotificationCenterService.startOf(s).getTime() > now)
      .sort((a, b) => NotificationCenterService.startOf(a) - NotificationCenterService.startOf(b))[0];

    return {
      items: items.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        message: n.message,
        read: Boolean(n.read),
        createdAt: n.createdAt,
        sessionId: n.sessionId ?? null,
        session: this.snapshot(byId.get(n.sessionId), email),
      })),
      page,
      hasMore,
      summary: {
        total: all.length,
        unread: all.filter((n) => !n.read).length,
        byType,
        pendingReplies,
        nextSession: this.snapshot(next, email),
      },
    };
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), after your sessions routes)
// =====================================================================
const notificationCenter = new NotificationCenterService(notificationsCollection, sessionsCollection);

// GET /notification-center/:email?type=session_requested&unread=1&page=1&limit=15
app.get('/notification-center/:email', async (req, res) => {
  try {
    res.send(await notificationCenter.center(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /notification-center/:email/read-all  -> mark everything as read
app.patch('/notification-center/:email/read-all', async (req, res) => {
  try {
    res.send(await notificationCenter.markAllRead(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /notification-center/:email/:notificationId/read  -> mark one as read
app.patch('/notification-center/:email/:notificationId/read', async (req, res) => {
  try {
    res.send(await notificationCenter.markRead(getEmail(req), req?.params?.notificationId));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /notification-center/:email/:notificationId  -> delete one
app.delete('/notification-center/:email/:notificationId', async (req, res) => {
  try {
    res.send(await notificationCenter.remove(getEmail(req), req?.params?.notificationId));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /notification-center/:email  -> delete every notification that was already read
app.delete('/notification-center/:email', async (req, res) => {
  try {
    res.send(await notificationCenter.clearRead(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// =====================================================================
//  LEARN&SHARE — USER OVERVIEW PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 3 places:
//    PART 1 -> collection : INSIDE run(), next to your other collections
//    PART 2 -> classes    : ABOVE run()   (below the sessions classes)
//    PART 3 -> routes     : INSIDE run(), right AFTER your sessions routes
//
//  Needs things you already have:
//    usersCollection, sessionsCollection, HttpError, getEmail, sendError,
//    notificationService  (from sessions.backend.js — used to tell a student
//                          "somebody rated you")
//
//  TWO routes:
//    GET  /overview/:email  -> everything the Overview page shows
//    POST /reviews/:email   -> rate the other student after a COMPLETED
//                              session (body: sessionId, rating 1-5, comment)
//
//  WHY A REVIEW ROUTE HERE?  The Overview shows ratings and reviews, so
//  there must be a way to create them. Your future "Reviews" page can
//  re-use the same "reviews" collection and this POST route.
//
//  Collection "reviews":
//    id, sessionId, reviewerEmail, reviewerName, reviewerGender,
//    revieweeEmail, revieweeName, rating (1-5), comment, topic, createdAt
//  Rule: ONE review per person per session.
//  (Optional, in MongoDB Atlas: a unique index on { sessionId: 1, reviewerEmail: 1 }
//   makes that rule bullet-proof.)
//
//  WHAT /overview/:email WORKS OUT (nothing new is saved for it):
//    kpis        credits (balance / reserved / available / change in 7 days),
//                sessions taught + learned (and this month), hours, rating
//    upcoming    my next accepted sessions
//    waiting     requests waiting for MY reply / requests I am waiting on
//    skills      skillsToTeach + skillsToLearn from the users document
//    charts      monthly (6 months), weekly credit flow (8 weeks),
//                busiest days, top skills, give-and-take balance
//    rating      average, count, 1-5 star distribution, latest reviews
//    toReview    completed sessions I have not rated yet
//    suggestions students who teach what I want to learn
//    completeness profile strength in percent, availability summary
//
//  NOTE: never uses HTTP 401 / 403 for normal problems, because your
//  useAxiosSecure logs the user out on 401 and redirects on 403.
//
//  OOP / SOLID used here:
//    - OverviewService : ONLY reads and does the sums (single job)
//    - ReviewService   : ONLY creates reviews (single job)
//    - Routes          : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART 1 — COLLECTION  (inside run(), next to your other collections)
// =====================================================================
const reviewsCollection = db.collection('reviews');


// =====================================================================
//  PART 2 — CLASSES  (above run(), below the sessions classes)
// =====================================================================

// ---------------------------------------------------------------------
// OverviewService: collects the data for the Overview page
// ---------------------------------------------------------------------
class OverviewService {
  static WEEKS = 8;
  static MONTHS = 6;
  static COST = 5;     // fallbacks if a session has no credit numbers
  static REWARD = 10;
  static WEEK_DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];

  constructor(usersCollection, sessionsCollection, reviewsCollection) {
    this.users = usersCollection;
    this.sessions = sessionsCollection;
    this.reviews = reviewsCollection;
  }

  // ---------- small date helpers (Bangladesh time, GMT+6) ----------

  // any date -> "YYYY-MM-DD" in Bangladesh
  static bdDay(value) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + 6 * 3600 * 1000).toISOString().slice(0, 10);
  }

  // "2026-12-10" + "18:30" -> Date
  static startOf(session) {
    return new Date(`${session?.date}T${session?.startTime}:00+06:00`);
  }

  // "2026-12-10" -> "thu"
  static dayKey(date) {
    const [y, m, d] = String(date).split('-').map(Number);
    return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  }

  // the last N weeks, oldest first: [{ start: "2026-11-01", end: "2026-11-07", label: "1 Nov" }, ...]
  static weekBuckets(count) {
    const today = new Date(`${OverviewService.bdDay(Date.now())}T00:00:00Z`).getTime();
    return Array.from({ length: count }, (_, i) => {
      const back = count - 1 - i;
      const end = new Date(today - back * 7 * 86400000);
      const start = new Date(end.getTime() - 6 * 86400000);
      return {
        start: start.toISOString().slice(0, 10),
        end: end.toISOString().slice(0, 10),
        label: start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
      };
    });
  }

  // the last N months, oldest first: [{ key: "2026-07", label: "Jul" }, ...]
  static monthBuckets(count) {
    const now = new Date(Date.now() + 6 * 3600 * 1000);
    return Array.from({ length: count }, (_, i) => {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1));
      return { key: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }) };
    });
  }

  // a clean list of skill names
  static names(value) {
    return [...new Set((Array.isArray(value) ? value : []).filter((n) => typeof n === 'string' && n.trim()).map((n) => n.trim()))];
  }

  // profile strength in percent (10 small checks)
  static completeness(user) {
    const checks = [
      user?.headline, user?.bio, user?.university, user?.department, user?.location, user?.gender,
      OverviewService.names(user?.skillsToTeach).length > 0,
      OverviewService.names(user?.skillsToLearn).length > 0,
      Array.isArray(user?.education) && user.education.length > 0,
      Object.values(user?.links ?? {}).some(Boolean),
    ];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }

  // total hours per week in one availability side ({ sat: [{start,end}], ... })
  static availabilityHours(side) {
    let minutes = 0;
    let days = 0;
    for (const day of OverviewService.WEEK_DAYS) {
      const slots = Array.isArray(side?.[day]) ? side[day] : [];
      if (slots.length > 0) days += 1;
      for (const s of slots) {
        const [a, b] = [String(s?.start).split(':').map(Number), String(s?.end).split(':').map(Number)];
        const diff = b[0] * 60 + b[1] - (a[0] * 60 + a[1]);
        if (Number.isFinite(diff) && diff > 0) minutes += diff;
      }
    }
    return { hours: Math.round((minutes / 60) * 10) / 10, days };
  }

  // ---------- the main answer ----------
  async getOverview(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const user = await this.users.findOne({ email });
    if (!user) throw new HttpError(404, 'User not found.');

    const all = await this.sessions
      .find({ $or: [{ learnerEmail: email }, { teacherEmail: email }], status: { $in: ['pending', 'accepted', 'completed'] } })
      .limit(500)
      .toArray();

    const iTeach = (s) => s.teacherEmail === email;
    const completed = all.filter((s) => s.status === 'completed');
    const accepted = all.filter((s) => s.status === 'accepted');
    const pending = all.filter((s) => s.status === 'pending');
    const doneAt = (s) => OverviewService.bdDay(s.completedAt ?? s.updatedAt ?? s.createdAt);
    const credit = (s) => (iTeach(s) ? Number(s.creditReward ?? OverviewService.REWARD) : -Number(s.creditCost ?? OverviewService.COST));
    const hours = (list) => Math.round((list.reduce((t, s) => t + Number(s.durationMinutes ?? 60), 0) / 60) * 10) / 10;

    const taught = completed.filter(iTeach);
    const learned = completed.filter((s) => !iTeach(s));
    const monthNow = OverviewService.bdDay(Date.now()).slice(0, 7);
    const today = OverviewService.bdDay(Date.now());
    const weekAgo = OverviewService.bdDay(Date.now() - 7 * 86400000);

    // ---------- credits ----------
    const balance = Number(user?.credits ?? 0);
    const reserved = all
      .filter((s) => s.learnerEmail === email && ['pending', 'accepted'].includes(s.status))
      .reduce((t, s) => t + Number(s.creditCost ?? OverviewService.COST), 0);
    const change7days = completed.filter((s) => (doneAt(s) ?? '') > weekAgo).reduce((t, s) => t + credit(s), 0);

    // ---------- upcoming sessions ----------
    const now = Date.now();
    const upcomingAll = accepted
      .filter((s) => OverviewService.startOf(s).getTime() > now)
      .sort((a, b) => OverviewService.startOf(a) - OverviewService.startOf(b));
    const upcoming = upcomingAll.slice(0, 5).map((s) => ({
      id: s.id,
      topic: s.topic,
      date: s.date,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes,
      mode: s.mode,
      myRole: iTeach(s) ? 'teacher' : 'learner',
      otherName: iTeach(s) ? s.learnerName : s.teacherName,
      otherGender: iTeach(s) ? s.learnerGender : s.teacherGender,
      meeting: s.meeting ?? null,
      startAt: OverviewService.startOf(s).toISOString(),
    }));
    const pendingIncoming = pending.filter((s) => iTeach(s) && OverviewService.startOf(s).getTime() > now).length;
    const pendingOutgoing = pending.filter((s) => !iTeach(s)).length;

    // ---------- charts ----------
    const months = OverviewService.monthBuckets(OverviewService.MONTHS).map((m) => ({ ...m, taught: 0, learned: 0 }));
    const weeks = OverviewService.weekBuckets(OverviewService.WEEKS).map((w) => ({ ...w, earned: 0, spent: 0 }));
    for (const s of completed) {
      const day = doneAt(s);
      if (!day) continue;
      const month = months.find((m) => m.key === day.slice(0, 7));
      if (month) iTeach(s) ? (month.taught += 1) : (month.learned += 1);
      const week = weeks.find((w) => day >= w.start && day <= w.end);
      if (week) credit(s) > 0 ? (week.earned += credit(s)) : (week.spent += Math.abs(credit(s)));
    }

    const busy = Object.fromEntries(OverviewService.WEEK_DAYS.map((d) => [d, 0]));
    for (const s of [...completed, ...accepted]) busy[OverviewService.dayKey(s.date)] += 1;
    const busiestDays = OverviewService.WEEK_DAYS.map((day) => ({ day, count: busy[day] }));

    const topicMap = new Map();
    for (const s of [...completed, ...accepted]) {
      const key = String(s.topic).toLowerCase();
      const row = topicMap.get(key) ?? { name: s.topic, taught: 0, learned: 0 };
      iTeach(s) ? (row.taught += 1) : (row.learned += 1);
      topicMap.set(key, row);
    }
    const topSkills = [...topicMap.values()].sort((a, b) => b.taught + b.learned - (a.taught + a.learned)).slice(0, 6);

    // ---------- ratings & reviews ----------
    const reviews = await this.reviews.find({ revieweeEmail: email }).limit(500).toArray();
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    reviews.forEach((r) => {
      if (distribution[r.rating] !== undefined) distribution[r.rating] += 1;
    });
    const average = reviews.length > 0 ? Math.round((reviews.reduce((t, r) => t + r.rating, 0) / reviews.length) * 10) / 10 : 0;
    const recentReviews = [...reviews]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 4)
      .map((r) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment ?? '',
        topic: r.topic ?? '',
        reviewerName: r.reviewerName ?? 'Student',
        reviewerGender: r.reviewerGender ?? '',
        createdAt: r.createdAt,
      }));

    // completed sessions I have not rated yet
    const myReviews = await this.reviews.find({ reviewerEmail: email }).limit(500).toArray();
    const rated = new Set(myReviews.map((r) => r.sessionId));
    const toReview = completed
      .filter((s) => !rated.has(s.id))
      .sort((a, b) => String(doneAt(b)).localeCompare(String(doneAt(a))))
      .slice(0, 5)
      .map((s) => ({
        sessionId: s.id,
        topic: s.topic,
        date: s.date,
        myRole: iTeach(s) ? 'teacher' : 'learner',
        otherName: iTeach(s) ? s.learnerName : s.teacherName,
        otherGender: iTeach(s) ? s.learnerGender : s.teacherGender,
      }));

    // ---------- suggestions: students who teach what I want to learn ----------
    const myLearn = OverviewService.names(user?.skillsToLearn);
    let suggestions = [];
    if (myLearn.length > 0) {
      const patterns = myLearn.map((n) => new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
      const docs = await this.users
        .find(
          { email: { $ne: email }, role: 'user', status: { $ne: 'suspended' }, skillsToTeach: { $in: patterns } },
          { projection: { email: 1, name: 1, gender: 1, university: 1, department: 1, skillsToTeach: 1 } }
        )
        .limit(20)
        .toArray();
      const wanted = myLearn.map((n) => n.toLowerCase());
      suggestions = docs
        .map((d) => ({
          email: d.email,
          name: d?.name ?? 'Student',
          gender: d?.gender ?? '',
          university: d?.university ?? '',
          department: d?.department ?? '',
          matchedSkills: OverviewService.names(d?.skillsToTeach).filter((s) => wanted.includes(s.toLowerCase())),
        }))
        .sort((a, b) => b.matchedSkills.length - a.matchedSkills.length)
        .slice(0, 4);
    }

    // ---------- availability summary ----------
    const teachTime = OverviewService.availabilityHours(user?.availability?.teach);
    const learnTime = OverviewService.availabilityHours(user?.availability?.learn);

    return {
      profile: {
        name: user?.name ?? 'Student',
        gender: user?.gender ?? '',
        university: user?.university ?? '',
        department: user?.department ?? '',
        headline: user?.headline ?? '',
        completeness: OverviewService.completeness(user),
      },
      kpis: {
        credits: { balance, reserved, available: balance - reserved, change7days },
        taught: { total: taught.length, thisMonth: taught.filter((s) => (doneAt(s) ?? '').startsWith(monthNow)).length, hours: hours(taught) },
        learned: { total: learned.length, thisMonth: learned.filter((s) => (doneAt(s) ?? '').startsWith(monthNow)).length, hours: hours(learned) },
        rating: { average, count: reviews.length },
        nextSession: upcoming[0] ?? null,
      },
      waiting: { pendingIncoming, pendingOutgoing },
      upcoming,
      skills: { teach: OverviewService.names(user?.skillsToTeach).slice(0, 12), learn: OverviewService.names(user?.skillsToLearn).slice(0, 12) },
      charts: { months, weeks, busiestDays, topSkills },
      rating: { average, count: reviews.length, distribution, recent: recentReviews },
      toReview,
      suggestions,
      availability: { teachHours: teachTime.hours, teachDays: teachTime.days, learnHours: learnTime.hours, learnDays: learnTime.days },
      today,
    };
  }
}

// ---------------------------------------------------------------------
// ReviewService: rate the other student after a COMPLETED session
// ---------------------------------------------------------------------
class ReviewService {
  static MAX_COMMENT = 300;

  constructor(usersCollection, sessionsCollection, reviewsCollection, notifier) {
    this.users = usersCollection;
    this.sessions = sessionsCollection;
    this.reviews = reviewsCollection;
    this.notifier = notifier; // the NotificationService from sessions.backend.js (optional)
  }

  async createReview(email, body = {}) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const me = await this.users.findOne({ email });
    if (!me) throw new HttpError(404, 'User not found.');

    // 1) check what the browser sent
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';
    const rating = Number(body?.rating);
    const comment = typeof body?.comment === 'string' ? body.comment.trim() : '';
    if (!sessionId) throw new HttpError(400, 'Please choose a session to review.');
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Rating must be a whole number from 1 to 5.');
    if (comment.length > ReviewService.MAX_COMMENT) {
      throw new HttpError(400, `Comment can be at most ${ReviewService.MAX_COMMENT} characters.`);
    }

    // 2) the session must be mine and completed
    const session = await this.sessions.findOne({ id: sessionId });
    const iTeach = session?.teacherEmail === email;
    const iLearn = session?.learnerEmail === email;
    if (!session || (!iTeach && !iLearn)) throw new HttpError(404, 'Session not found.');
    if (session.status !== 'completed') throw new HttpError(400, 'You can review a session after it is completed.');

    // 3) only once
    if (await this.reviews.findOne({ sessionId, reviewerEmail: email })) {
      throw new HttpError(409, 'You already reviewed this session.');
    }

    // 4) save it
    const review = {
      id: makeUuid(),
      sessionId,
      reviewerEmail: email,
      reviewerName: me?.name ?? 'Student',
      reviewerGender: me?.gender ?? '',
      revieweeEmail: iTeach ? session.learnerEmail : session.teacherEmail,
      revieweeName: iTeach ? session.learnerName : session.teacherName,
      rating,
      comment,
      topic: session.topic,
      createdAt: new Date(),
    };
    await this.reviews.insertOne(review);

    // 5) tell the other student
    if (this.notifier?.notify) {
      await this.notifier.notify(review.revieweeEmail, {
        type: 'review_received',
        title: 'New review',
        message: `${review.reviewerName} rated you ${rating} ${rating === 1 ? 'star' : 'stars'} for "${session.topic}".`,
        sessionId,
      });
    }
    return { id: review.id, sessionId, rating, comment };
  }
}


// =====================================================================
//  PART 3 — ROUTES  (inside run(), right after your sessions routes)
// =====================================================================
const overviewService = new OverviewService(usersCollection, sessionsCollection, reviewsCollection);
const reviewService = new ReviewService(usersCollection, sessionsCollection, reviewsCollection, notificationService);

// GET /overview/:email  -> everything for the Overview page
app.get('/overview/:email', async (req, res) => {
  try {
    res.send(await overviewService.getOverview(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /reviews/:email  -> rate the other student after a completed session
app.post('/reviews/:email', async (req, res) => {
  try {
    res.status(201).send(await reviewService.createReview(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// =====================================================================
//  LEARN&SHARE — ADMIN CREDIT REQUESTS PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> classes: ABOVE run()   (below the sessions classes)
//    PART B -> routes : INSIDE run(), right AFTER your sessions routes
//
//  Needs things you already have:
//    usersCollection, sessionsCollection, creditRequestsCollection,
//    HttpError, getEmail, sendError, makeUuid (sessions.backend.js),
//    notificationService (sessions.backend.js)
//
//  WHAT THE ADMIN CAN DO
//    GET    /admin/credit-requests/:email                 list + stats (filters, search, sort, paging)
//    PATCH  /admin/credit-requests/:email/:id/:action     approve | decline | reopen
//    DELETE /admin/credit-requests/:email/:id             delete a request
//    POST   /admin/credit-requests/:email/bulk            approve / decline / delete many
//    POST   /admin/credit-requests/:email/grant           give credits to a student directly
//    GET    /admin/credit-requests/:email/students?q=     find a student for a direct grant
//    (":email" is the ADMIN's own email, like the other routes.)
//
//  HOW A REQUEST LOOKS (collection "creditRequests"):
//    id, email, name, amount (asked), reason, status, createdAt            <- made by the student
//    status = "pending" | "approved" | "rejected" (shown as "Declined")
//    grantedAmount, adminNote, declineReason, respondedAt, respondedBy,
//    respondedByName, source ("student" | "admin"), archived               <- added by the admin
//
//  WHAT HAPPENS ON APPROVE
//    1) the request is marked "approved" (only if it is still "pending",
//       so two clicks can never pay twice)
//    2) users.credits goes up by the granted amount
//    3) if step 2 fails, step 1 is undone
//    4) the student gets a notification
//  The student's Wallet shows it as "Credits from admin" automatically.
//
//  DELETE RULES (so wallets never lose their history):
//    - pending / declined requests are deleted for good
//    - APPROVED requests are only ARCHIVED (hidden from this list). The
//      credits already given stay with the student and in their wallet.
//
//  OLD REQUESTS: requests made before this page existed have no "id".
//  This code gives them one the first time they appear in the list.
//
//  SECURITY NOTE: every route first checks that the email belongs to a user
//  with role "admin" in the users collection (otherwise HTTP 403, and your
//  useAxiosSecure sends the person to /forbidden). Because you chose not to
//  use login tokens, the server trusts that email. Before a real launch,
//  add a token check in front of the /admin routes.
//
//  OOP / SOLID used here:
//    - CreditAction (parent) -> ApproveAction / DeclineAction / ReopenAction
//        POLYMORPHISM: the service just calls action.apply(...).
//    - CreditRequestAdminService : ONLY database work for this page
//    - Routes                    : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASSES  (above run(), below the sessions classes)
// =====================================================================

// ---------------------------------------------------------------------
// CreditAction (PARENT): one thing an admin can do to a request.
// Children: ApproveAction, DeclineAction, ReopenAction.
// ---------------------------------------------------------------------
class CreditAction {
  static MAX_GRANT = 200; // most credits one approval / grant can give

  constructor({ name, allowedStatuses }) {
    this.name = name;
    this.allowedStatuses = allowedStatuses;
  }

  static text(value, max = 200) {
    return (typeof value === 'string' ? value.trim() : '').slice(0, max + 1);
  }

  // Can this action happen in the request's current status?
  checkStatus(request) {
    if (!this.allowedStatuses.includes(request.status)) {
      throw new HttpError(409, `This request is already ${request.status === 'rejected' ? 'declined' : request.status}.`);
    }
  }

  // Children must write this. It returns:
  //   { status, set: {...}, revertSet?: {...}, afterSave?: async () => {}, notify?: [...] }
  async apply() {
    throw new Error('apply() must be written in the child class.');
  }
}

// APPROVE: give credits (the admin may change the amount)
class ApproveAction extends CreditAction {
  constructor() {
    super({ name: 'approve', allowedStatuses: ['pending'] });
  }

  async apply({ request, body, admin, service }) {
    const amount = Number(body?.amount ?? request.amount);
    const note = CreditAction.text(body?.note);
    if (!Number.isInteger(amount) || amount < 1 || amount > CreditAction.MAX_GRANT) {
      throw new HttpError(400, `Amount must be a whole number from 1 to ${CreditAction.MAX_GRANT}.`);
    }
    if (note.length > 200) throw new HttpError(400, 'Note can be at most 200 characters.');

    const changed = amount !== Number(request.amount);
    return {
      status: 'approved',
      set: {
        grantedAmount: amount,
        adminNote: note,
        declineReason: '',
        respondedAt: new Date(),
        respondedBy: admin.email,
        respondedByName: admin?.name ?? 'Admin',
      },
      revertSet: { grantedAmount: null, adminNote: '', respondedAt: null, respondedBy: null, respondedByName: '' },
      // runs AFTER the status was saved; if it fails the status is rolled back
      afterSave: () => service.addCredits(request.email, amount),
      notify: [
        {
          to: request.email,
          type: 'credit_approved',
          title: 'Credits added',
          message: `${admin?.name ?? 'The admin'} approved your request: +${amount} credits${changed ? ` (you asked for ${request.amount})` : ''}.${note ? ` Note: ${note}` : ''}`,
        },
      ],
    };
  }
}

// DECLINE: say no (with an optional reason the student will read)
class DeclineAction extends CreditAction {
  constructor() {
    super({ name: 'decline', allowedStatuses: ['pending'] });
  }

  async apply({ request, body, admin }) {
    const reason = CreditAction.text(body?.reason ?? body?.note);
    if (reason.length > 200) throw new HttpError(400, 'Reason can be at most 200 characters.');

    return {
      status: 'rejected',
      set: {
        declineReason: reason,
        adminNote: '',
        grantedAmount: null,
        respondedAt: new Date(),
        respondedBy: admin.email,
        respondedByName: admin?.name ?? 'Admin',
      },
      revertSet: { declineReason: '', respondedAt: null, respondedBy: null, respondedByName: '' },
      notify: [
        {
          to: request.email,
          type: 'credit_declined',
          title: 'Credit request declined',
          message: `Your request for ${request.amount} credits was declined.${reason ? ` Reason: ${reason}` : ''}`,
        },
      ],
    };
  }
}

// REOPEN: bring a declined request back to "pending"
class ReopenAction extends CreditAction {
  constructor() {
    super({ name: 'reopen', allowedStatuses: ['rejected'] });
  }

  async apply() {
    return {
      status: 'pending',
      set: { declineReason: '', adminNote: '', grantedAmount: null, respondedAt: null, respondedBy: null, respondedByName: '' },
      revertSet: {},
    };
  }
}

// One ready-made object per action (the URL says which one to use)
const CREDIT_ACTIONS = {
  approve: new ApproveAction(),
  decline: new DeclineAction(),
  reopen: new ReopenAction(),
};

// ---------------------------------------------------------------------
// CreditRequestAdminService: all database work for the admin page
// ---------------------------------------------------------------------
class CreditRequestAdminService {
  static STATUSES = ['pending', 'approved', 'rejected'];
  static MAX_PAGE_SIZE = 30;
  static MAX_BULK = 50;

  constructor(usersCollection, sessionsCollection, creditRequestsCollection, notifier) {
    this.users = usersCollection;
    this.sessions = sessionsCollection;
    this.requests = creditRequestsCollection;
    this.notifier = notifier; // the NotificationService from sessions.backend.js
  }

  // Only real admins may use the credit desk
  async requireAdmin(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const admin = await this.users.findOne({ email, role: 'admin' });
    if (!admin) throw new HttpError(403, 'Only admins can use the credit desk.');
    return admin;
  }

  // Adds (or removes, with a minus) credits. Fails if the student does not exist.
  async addCredits(email, amount) {
    const result = await this.users.updateOne({ email }, { $inc: { credits: amount } });
    if (!result?.matchedCount) throw new HttpError(404, 'That student account no longer exists.');
  }

  async notify(to, note) {
    if (this.notifier?.notify) await this.notifier.notify(to, note);
  }

  static docId(request) {
    return request?.id ?? String(request?._id);
  }

  // Old requests have no "id" yet: give them one (once)
  async ensureIds(docs) {
    for (const doc of docs) {
      if (!doc.id) {
        doc.id = makeUuid();
        await this.requests.updateOne({ _id: doc._id }, { $set: { id: doc.id } });
      }
    }
  }

  // ---------- list + stats ----------
  async list(adminEmail, query = {}) {
    await this.requireAdmin(adminEmail);

    const status = CreditRequestAdminService.STATUSES.includes(query?.status) ? query.status : '';
    const q = CreditAction.text(query?.q, 40);
    const sortKey = ['oldest', 'amount'].includes(query?.sort) ? query.sort : 'newest';
    const limit = Math.min(Math.max(parseInt(query?.limit, 10) || 10, 1), CreditRequestAdminService.MAX_PAGE_SIZE);
    const page = Math.min(Math.max(parseInt(query?.page, 10) || 1, 1), 50);

    const filter = { archived: { $ne: true } };
    if (status) filter.status = status;
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { reason: rx }];
    }

    const sortSpec = { newest: { createdAt: -1 }, oldest: { createdAt: 1 }, amount: { amount: -1 } }[sortKey];
    const start = (page - 1) * limit;
    const fetched = await this.requests.find(filter).sort(sortSpec).limit(start + limit + 1).toArray();
    const docs = fetched.slice(start, start + limit);
    await this.ensureIds(docs);

    return {
      items: await this.shapeMany(docs),
      page,
      hasMore: fetched.length > start + limit,
      total: await this.requests.countDocuments(filter),
      stats: await this.stats(),
    };
  }

  // Adds the student's details + history next to each request (so the admin can decide)
  async shapeMany(docs) {
    if (docs.length === 0) return [];
    const emails = [...new Set(docs.map((d) => d.email))];

    const users = await this.users.find({ email: { $in: emails } }).toArray();
    const completed = await this.sessions
      .find({ status: 'completed', $or: [{ learnerEmail: { $in: emails } }, { teacherEmail: { $in: emails } }] })
      .limit(2000)
      .toArray();
    const history = await this.requests.find({ email: { $in: emails } }).limit(1000).toArray();

    return docs.map((r) => {
      const user = users.find((u) => u.email === r.email);
      const others = history.filter((h) => h.email === r.email && CreditRequestAdminService.docId(h) !== CreditRequestAdminService.docId(r));
      const earlier = others.filter((h) => new Date(h.createdAt) < new Date(r.createdAt));
      return {
        id: CreditRequestAdminService.docId(r),
        email: r.email,
        name: user?.name ?? r.name ?? 'Student',
        gender: user?.gender ?? '',
        university: user?.university ?? '',
        department: user?.department ?? '',
        amount: r.amount,
        grantedAmount: r.grantedAmount ?? null,
        reason: r.reason ?? '',
        status: r.status ?? 'pending',
        source: r.source ?? 'student',
        adminNote: r.adminNote ?? '',
        declineReason: r.declineReason ?? '',
        createdAt: r.createdAt,
        respondedAt: r.respondedAt ?? null,
        respondedByName: r.respondedByName ?? '',
        student: {
          exists: Boolean(user),
          balance: Number(user?.credits ?? 0),
          completedSessions: completed.filter((s) => s.learnerEmail === r.email || s.teacherEmail === r.email).length,
          earlierRequests: earlier.length,
          earlierApprovedCredits: earlier.filter((h) => h.status === 'approved').reduce((t, h) => t + Number(h.grantedAmount ?? h.amount ?? 0), 0),
        },
      };
    });
  }

  // Numbers for the top of the page
  async stats() {
    const all = await this.requests.find({}).limit(3000).toArray();
    const visible = all.filter((r) => !r.archived);
    const sum = (list, pick) => list.reduce((t, r) => t + Number(pick(r) ?? 0), 0);
    const granted = (r) => r.grantedAmount ?? r.amount;

    const pending = visible.filter((r) => r.status === 'pending');
    const approved = visible.filter((r) => r.status === 'approved');
    const rejected = visible.filter((r) => r.status === 'rejected');

    const weekAgo = Date.now() - 7 * 86400000;
    const monthStart = new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 7);
    const approvedAll = all.filter((r) => r.status === 'approved'); // archived ones are real credits too
    const at = (r) => new Date(r.respondedAt ?? r.createdAt).getTime();

    const recent = visible
      .filter((r) => r.status !== 'pending' && r.respondedAt)
      .sort((a, b) => new Date(b.respondedAt) - new Date(a.respondedAt))
      .slice(0, 6)
      .map((r) => ({
        id: CreditRequestAdminService.docId(r),
        name: r.name ?? 'Student',
        status: r.status,
        amount: r.status === 'approved' ? granted(r) : r.amount,
        at: r.respondedAt,
        by: r.respondedByName ?? '',
      }));

    return {
      total: visible.length,
      pending: { count: pending.length, credits: sum(pending, (r) => r.amount) },
      approved: { count: approved.length, credits: sum(approved, granted) },
      rejected: { count: rejected.length },
      grantedTotal: sum(approvedAll, granted),
      grantedLast7Days: sum(approvedAll.filter((r) => at(r) >= weekAgo), granted),
      grantedThisMonth: sum(approvedAll.filter((r) => new Date(at(r) + 6 * 3600 * 1000).toISOString().slice(0, 7) === monthStart), granted),
      oldestPendingAt: pending.length ? pending.map((r) => r.createdAt).sort((a, b) => new Date(a) - new Date(b))[0] : null,
      recent,
    };
  }

  // ---------- approve / decline / reopen ----------
  async performAction(adminEmail, requestId, actionName, body) {
    const admin = await this.requireAdmin(adminEmail);
    const action = CREDIT_ACTIONS[actionName];
    if (!action) throw new HttpError(404, 'Unknown action.');

    const request = await this.requests.findOne({ id: requestId });
    if (!request) throw new HttpError(404, 'Request not found.');

    action.checkStatus(request);
    const previousStatus = request.status; // remembered, in case we must undo

    const result = await action.apply({ request, body, admin, service: this });

    // Save the new status ONLY if nobody changed it meanwhile (stops double payments)
    const saved = await this.requests.updateOne(
      { id: requestId, status: previousStatus },
      { $set: { ...result.set, status: result.status, updatedAt: new Date() } }
    );
    if (!saved?.matchedCount) throw new HttpError(409, 'This request was just updated by someone else. Please refresh.');

    if (result.afterSave) {
      try {
        await result.afterSave();
      } catch (error) {
        await this.requests.updateOne({ id: requestId }, { $set: { ...(result.revertSet ?? {}), status: previousStatus, updatedAt: new Date() } });
        throw error;
      }
    }
    for (const note of result.notify ?? []) await this.notify(note.to, note);

    const [shaped] = await this.shapeMany([await this.requests.findOne({ id: requestId })]);
    return shaped;
  }

  // ---------- delete ----------
  async deleteRequest(adminEmail, requestId) {
    await this.requireAdmin(adminEmail);
    const request = await this.requests.findOne({ id: requestId });
    if (!request) throw new HttpError(404, 'Request not found.');

    if (request.status === 'approved') {
      // keep the student's wallet history: just hide it from this list
      await this.requests.updateOne({ id: requestId }, { $set: { archived: true, updatedAt: new Date() } });
      return { id: requestId, archived: true };
    }
    await this.requests.deleteOne({ id: requestId });
    return { id: requestId, archived: false };
  }

  // ---------- many at once ----------
  async bulk(adminEmail, body = {}) {
    await this.requireAdmin(adminEmail);
    const action = body?.action;
    if (!['approve', 'decline', 'delete'].includes(action)) throw new HttpError(400, 'Action must be approve, decline or delete.');

    const ids = [...new Set(Array.isArray(body?.ids) ? body.ids.filter((id) => typeof id === 'string' && id) : [])];
    if (ids.length === 0) throw new HttpError(400, 'Choose at least one request.');
    if (ids.length > CreditRequestAdminService.MAX_BULK) {
      throw new HttpError(400, `You can change at most ${CreditRequestAdminService.MAX_BULK} requests at once.`);
    }

    let done = 0;
    const failed = [];
    for (const id of ids) {
      try {
        if (action === 'delete') await this.deleteRequest(adminEmail, id);
        else await this.performAction(adminEmail, id, action, { reason: body?.reason, note: body?.note }); // approve uses the asked amount
        done += 1;
      } catch (error) {
        failed.push({ id, message: error?.message ?? 'Failed' });
      }
    }
    return { done, failed };
  }

  // ---------- give credits without a request ----------
  async grantDirect(adminEmail, body = {}) {
    const admin = await this.requireAdmin(adminEmail);
    const studentEmail = CreditAction.text(body?.studentEmail, 120).toLowerCase();
    const amount = Number(body?.amount);
    const note = CreditAction.text(body?.note);

    if (!studentEmail.includes('@')) throw new HttpError(400, 'Please choose a student.');
    if (!Number.isInteger(amount) || amount < 1 || amount > CreditAction.MAX_GRANT) {
      throw new HttpError(400, `Amount must be a whole number from 1 to ${CreditAction.MAX_GRANT}.`);
    }
    if (note.length > 200) throw new HttpError(400, 'Note can be at most 200 characters.');

    const student = await this.users.findOne({ email: studentEmail });
    if (!student || student.role !== 'user' || student.status === 'suspended') throw new HttpError(404, 'That student is not available.');

    await this.addCredits(studentEmail, amount);
    const now = new Date();
    const record = {
      id: makeUuid(),
      email: studentEmail,
      name: student?.name ?? '',
      amount,
      grantedAmount: amount,
      reason: note,
      status: 'approved',
      source: 'admin',
      adminNote: note,
      createdAt: now,
      respondedAt: now,
      respondedBy: admin.email,
      respondedByName: admin?.name ?? 'Admin',
      updatedAt: now,
    };
    try {
      await this.requests.insertOne(record);
    } catch (error) {
      await this.addCredits(studentEmail, -amount); // could not save the record: take the credits back
      throw error;
    }

    await this.notify(studentEmail, {
      type: 'credit_approved',
      title: 'Credits added',
      message: `${admin?.name ?? 'The admin'} added ${amount} credits to your wallet.${note ? ` Note: ${note}` : ''}`,
    });
    const [shaped] = await this.shapeMany([record]);
    return shaped;
  }

  // ---------- find a student for a direct grant ----------
  async searchStudents(adminEmail, query = {}) {
    await this.requireAdmin(adminEmail);
    const q = CreditAction.text(query?.q, 40);
    if (q.length < 2) return [];

    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const docs = await this.users
      .find(
        { role: 'user', status: { $ne: 'suspended' }, $or: [{ name: rx }, { email: rx }, { university: rx }] },
        { projection: { email: 1, name: 1, gender: 1, university: 1, credits: 1 } }
      )
      .limit(8)
      .toArray();
    return docs.map((d) => ({ email: d.email, name: d?.name ?? 'Student', gender: d?.gender ?? '', university: d?.university ?? '', credits: Number(d?.credits ?? 0) }));
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), right after your sessions routes)
// =====================================================================
const creditDesk = new CreditRequestAdminService(usersCollection, sessionsCollection, creditRequestsCollection, notificationService);

// GET /admin/credit-requests/:email?status=pending&q=lina&sort=newest&page=1
app.get('/admin/credit-requests/:email', async (req, res) => {
  try {
    res.send(await creditDesk.list(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /admin/credit-requests/:email/students?q=lina  -> students for a direct grant
app.get('/admin/credit-requests/:email/students', async (req, res) => {
  try {
    res.send(await creditDesk.searchStudents(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /admin/credit-requests/:email/grant  -> give credits without a request
app.post('/admin/credit-requests/:email/grant', async (req, res) => {
  try {
    res.status(201).send(await creditDesk.grantDirect(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /admin/credit-requests/:email/bulk  -> { action, ids, reason }
app.post('/admin/credit-requests/:email/bulk', async (req, res) => {
  try {
    res.send(await creditDesk.bulk(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /admin/credit-requests/:email/:requestId/:action  (approve | decline | reopen)
app.patch('/admin/credit-requests/:email/:requestId/:action', async (req, res) => {
  try {
    res.send(await creditDesk.performAction(getEmail(req), req?.params?.requestId, req?.params?.action, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /admin/credit-requests/:email/:requestId
app.delete('/admin/credit-requests/:email/:requestId', async (req, res) => {
  try {
    res.send(await creditDesk.deleteRequest(getEmail(req), req?.params?.requestId));
  } catch (error) {
    sendError(res, error);
  }
});


// =====================================================================
//  LEARN&SHARE — ADMIN MANAGE USERS PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> classes: ABOVE run(), BELOW the credit desk classes
//    PART B -> routes : INSIDE run(), right AFTER the credit desk routes
//
//  Needs things you already have:
//    usersCollection, sessionsCollection, creditRequestsCollection,
//    HttpError, getEmail, sendError, notificationService,
//    CreditAction + creditDesk (from the credit desk backend file)
//
//  WHAT THE ADMIN CAN DO
//    GET   /admin/users/:email                          list + stats (filters, search, sort, paging)
//    GET   /admin/users/:email/:target/details          one user: profile, credit history, recent sessions
//    PATCH /admin/users/:email/:target/suspend          suspend a user   { reason }
//    PATCH /admin/users/:email/:target/reactivate       lift a suspension
//    POST  /admin/users/:email/:target/credits          give credits     { amount, note }
//    DELETE /admin/users/:email/:target                 delete a user    { confirmEmail }
//    (":email" is the ADMIN's email, ":target" is the STUDENT's email.)
//
//  APPROVING CREDIT REQUESTS from this page uses the route you already have:
//    PATCH /admin/credit-requests/:email/:requestId/approve   { amount, note }
//  so the request status, the user's credits and the notification are
//  updated by the same safe code (no double payment).
//
//  WHAT THE DATABASE GETS
//    suspend    -> users: status "suspended", suspendedAt, suspendedBy, suspendReason
//    reactivate -> users: status "active", suspension fields removed
//    credits    -> users.credits goes up + a record in "creditRequests" (source "admin")
//  Both suspend and reactivate send the student a notification.
//
//  RULES
//    - only users with role "user" can be suspended (admins are protected)
//    - a suspended user cannot receive a direct grant (the credit desk blocks it)
//    - REMEMBER: your LOGIN / protected routes must also reject users whose
//      status is "suspended", otherwise the suspension only changes the label.
//
//  OOP / SOLID:
//    UserAdminService : ONLY database work for this page (reuses creditDesk for credits)
//    Routes           : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASS  (above run(), below the credit desk classes)
// =====================================================================
class UserAdminService {
  static MAX_PAGE_SIZE = 30;
  static ESCAPE = /[.*+?^${}()|[\]\\]/g;

  // desk = the CreditRequestAdminService object (it already knows the collections)
  constructor(desk) {
    this.desk = desk;
    this.users = desk.users;
    this.sessions = desk.sessions;
    this.requests = desk.requests;
    this.notifications = desk.notifier?.notifications; // the "notifications" collection
  }

  static email(value) {
    return CreditAction.text(value, 120).toLowerCase();
  }

  // Emails of students who have a pending credit request.
  // (Uses find, not distinct, because distinct can be rejected by Stable API strict mode.)
  async pendingAskerEmails() {
    const rows = await this.requests
      .find({ status: 'pending', archived: { $ne: true } }, { projection: { email: 1, _id: 0 } })
      .limit(3000)
      .toArray();
    return [...new Set(rows.map((r) => r.email))];
  }

  // ---------- list + stats ----------
  async list(adminEmail, query = {}) {
    await this.desk.requireAdmin(adminEmail);

    const status = ['active', 'suspended'].includes(query?.status) ? query.status : '';
    const q = CreditAction.text(query?.q, 40);
    const sortKey = ['name', 'credits'].includes(query?.sort) ? query.sort : 'newest';
    const limit = Math.min(Math.max(parseInt(query?.limit, 10) || 10, 1), UserAdminService.MAX_PAGE_SIZE);
    const page = Math.min(Math.max(parseInt(query?.page, 10) || 1, 1), 100);

    const filter = { role: 'user' };
    if (status === 'suspended') filter.status = 'suspended';
    if (status === 'active') filter.status = { $ne: 'suspended' };
    if (q) {
      const rx = new RegExp(q.replace(UserAdminService.ESCAPE, '\\$&'), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { university: rx }, { department: rx }];
    }
    // "only users who asked for credits"
    if (query?.pending === 'true') {
      filter.email = { $in: await this.pendingAskerEmails() };
    }

    const sortSpec = {
      newest: { created_at: -1, _id: -1 }, // your register route saves "created_at"
      name: { name: 1, _id: 1 },
      credits: { credits: -1, _id: 1 },
    }[sortKey];

    const fetched = await this.users
      .find(filter)
      .sort(sortSpec)
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .toArray();
    const docs = fetched.slice(0, limit);

    return {
      items: await this.shapeMany(docs),
      page,
      hasMore: fetched.length > limit,
      total: await this.users.countDocuments(filter),
      stats: await this.stats(),
    };
  }

  // Adds pending credit requests + session count next to each user
  async shapeMany(docs) {
    if (docs.length === 0) return [];
    const emails = docs.map((d) => d.email);

    const pending = await this.requests.find({ email: { $in: emails }, status: 'pending', archived: { $ne: true } }).sort({ createdAt: 1 }).toArray();
    await this.desk.ensureIds(pending);
    const completed = await this.sessions
      .find({ status: 'completed', $or: [{ learnerEmail: { $in: emails } }, { teacherEmail: { $in: emails } }] })
      .limit(2000)
      .toArray();

    return docs.map((u) => ({
      email: u.email,
      name: u?.name ?? 'Student',
      gender: u?.gender ?? '',
      university: u?.university ?? '',
      department: u?.department ?? '',
      status: u?.status === 'suspended' ? 'suspended' : 'active',
      credits: Number(u?.credits ?? 0),
      createdAt: u?.created_at ?? u?.createdAt ?? null,
      suspendedAt: u?.suspendedAt ?? null,
      suspendedByName: u?.suspendedByName ?? '',
      suspendReason: u?.suspendReason ?? '',
      completedSessions: completed.filter((s) => s.learnerEmail === u.email || s.teacherEmail === u.email).length,
      pendingRequests: pending
        .filter((r) => r.email === u.email)
        .map((r) => ({ id: r.id, amount: r.amount, reason: r.reason ?? '', createdAt: r.createdAt })),
    }));
  }

  // Numbers for the top of the page
  async stats() {
    const base = { role: 'user' };
    const total = await this.users.countDocuments(base);
    const suspended = await this.users.countDocuments({ ...base, status: 'suspended' });
    const sums = await this.users.aggregate([{ $match: base }, { $group: { _id: null, credits: { $sum: '$credits' } } }]).toArray();
    const askers = await this.pendingAskerEmails();

    return {
      total,
      active: total - suspended,
      suspended,
      creditsInCirculation: Number(sums?.[0]?.credits ?? 0),
      withPendingRequests: askers.length,
    };
  }

  async findStudent(targetEmail) {
    const email = UserAdminService.email(targetEmail);
    const user = await this.users.findOne({ email, role: 'user' });
    if (!user) throw new HttpError(404, 'That student was not found.');
    return user;
  }

  // ---------- one user in detail ----------
  async details(adminEmail, targetEmail) {
    await this.desk.requireAdmin(adminEmail);
    const user = await this.findStudent(targetEmail);

    const history = await this.requests.find({ email: user.email }).sort({ createdAt: -1 }).limit(10).toArray();
    await this.desk.ensureIds(history);
    const sessions = await this.sessions
      .find({ $or: [{ learnerEmail: user.email }, { teacherEmail: user.email }] })
      .sort({ date: -1 })
      .limit(5)
      .toArray();

    const [shaped] = await this.shapeMany([user]);
    return {
      user: shaped,
      credits: {
        received: history.filter((h) => h.status === 'approved').reduce((t, h) => t + Number(h.grantedAmount ?? h.amount ?? 0), 0),
        history: history.map((h) => ({
          id: h.id,
          status: h.status ?? 'pending',
          amount: h.amount,
          grantedAmount: h.grantedAmount ?? null,
          source: h.source ?? 'student',
          reason: h.reason ?? '',
          createdAt: h.createdAt,
        })),
      },
      sessions: sessions.map((s) => ({
        id: s?.id ?? String(s?._id),
        topic: s?.topic ?? '',
        date: s?.date ?? '',
        status: s?.status ?? '',
        role: s.teacherEmail === user.email ? 'teacher' : 'learner',
      })),
    };
  }

  // ---------- suspend / reactivate ----------
  async suspend(adminEmail, targetEmail, body = {}) {
    const admin = await this.desk.requireAdmin(adminEmail);
    const user = await this.findStudent(targetEmail);
    if (user.status === 'suspended') throw new HttpError(409, 'This user is already suspended.');

    const reason = CreditAction.text(body?.reason);
    if (reason.length > 200) throw new HttpError(400, 'Reason can be at most 200 characters.');

    await this.users.updateOne(
      { email: user.email, role: 'user' },
      { $set: { status: 'suspended', suspendedAt: new Date(), suspendedBy: admin.email, suspendedByName: admin?.name ?? 'Admin', suspendReason: reason } }
    );
    await this.desk.notify(user.email, {
      type: 'account_suspended',
      title: 'Account suspended',
      message: `Your account was suspended by an admin.${reason ? ` Reason: ${reason}` : ''}`,
    });
    const [shaped] = await this.shapeMany([await this.users.findOne({ email: user.email })]);
    return shaped;
  }

  async reactivate(adminEmail, targetEmail) {
    await this.desk.requireAdmin(adminEmail);
    const user = await this.findStudent(targetEmail);
    if (user.status !== 'suspended') throw new HttpError(409, 'This user is not suspended.');

    await this.users.updateOne(
      { email: user.email, role: 'user' },
      { $set: { status: 'active' }, $unset: { suspendedAt: '', suspendedBy: '', suspendedByName: '', suspendReason: '' } }
    );
    await this.desk.notify(user.email, {
      type: 'account_reactivated',
      title: 'Account active again',
      message: 'Your account was reactivated. Welcome back!',
    });
    const [shaped] = await this.shapeMany([await this.users.findOne({ email: user.email })]);
    return shaped;
  }

  // ---------- delete a user ----------
  // body: { confirmEmail }  (must match the user's email, a guard against wrong clicks)
  //
  // What happens:
  //   1) open sessions (pending / accepted) of this user are CANCELLED and the
  //      other student is told
  //   2) pending + declined credit requests are deleted; APPROVED ones are only
  //      archived (so the credit history in other reports stays correct)
  //   3) the user's notifications are deleted
  //   4) the user document is deleted
  // Completed sessions and reviews are KEPT, because other students' wallets
  // and ratings depend on them.
  async deleteUser(adminEmail, targetEmail, body = {}) {
    const admin = await this.desk.requireAdmin(adminEmail);
    const user = await this.findStudent(targetEmail); // admins can never be deleted

    if (UserAdminService.email(body?.confirmEmail) !== user.email) {
      throw new HttpError(400, 'Type the exact email of the user to confirm the deletion.');
    }

    // 1) cancel open sessions
    const open = await this.sessions
      .find({ status: { $in: ['pending', 'accepted'] }, $or: [{ learnerEmail: user.email }, { teacherEmail: user.email }] })
      .limit(500)
      .toArray();
    const now = new Date();
    for (const s of open) {
      await this.sessions.updateOne(
        { id: s.id, status: { $in: ['pending', 'accepted'] } },
        {
          $set: { status: 'cancelled', statusReason: 'The other student’s account was removed.', cancelledAt: now, updatedAt: now },
          $push: { statusHistory: { status: 'cancelled', at: now, by: admin.email } },
        }
      );
      const other = s.teacherEmail === user.email ? s.learnerEmail : s.teacherEmail;
      await this.desk.notify(other, {
        type: 'session_cancelled',
        title: 'Session cancelled',
        message: `Your "${s.topic}" session was cancelled because the other student’s account was removed.`,
        sessionId: s.id,
      });
    }

    // 2) credit requests
    await this.requests.deleteMany({ email: user.email, status: { $in: ['pending', 'rejected'] } });
    await this.requests.updateMany({ email: user.email, status: 'approved' }, { $set: { archived: true, updatedAt: now } });

    // 3) notifications
    if (this.notifications) await this.notifications.deleteMany({ to: user.email });

    // 4) the account itself (role is checked again so an admin can never be removed)
    const result = await this.users.deleteOne({ email: user.email, role: 'user' });
    if (!result?.deletedCount) throw new HttpError(404, 'That student was not found.');

    return { email: user.email, deleted: true, cancelledSessions: open.length };
  }

  // ---------- give credits (reuses the credit desk, so it is saved as an "admin" record) ----------
  async giveCredits(adminEmail, targetEmail, body = {}) {
    await this.desk.requireAdmin(adminEmail);
    await this.findStudent(targetEmail);
    return this.desk.grantDirect(adminEmail, { studentEmail: UserAdminService.email(targetEmail), amount: body?.amount, note: body?.note });
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), right after the credit desk routes)
// =====================================================================
const userDesk = new UserAdminService(creditDesk);

// GET /admin/users/:email?status=active&q=lina&sort=newest&page=1&pending=true
app.get('/admin/users/:email', async (req, res) => {
  try {
    res.send(await userDesk.list(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /admin/users/:email/:target/details
app.get('/admin/users/:email/:target/details', async (req, res) => {
  try {
    res.send(await userDesk.details(getEmail(req), req?.params?.target));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /admin/users/:email/:target/suspend   { reason }
app.patch('/admin/users/:email/:target/suspend', async (req, res) => {
  try {
    res.send(await userDesk.suspend(getEmail(req), req?.params?.target, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /admin/users/:email/:target/reactivate
app.patch('/admin/users/:email/:target/reactivate', async (req, res) => {
  try {
    res.send(await userDesk.reactivate(getEmail(req), req?.params?.target));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /admin/users/:email/:target/credits   { amount, note }
app.post('/admin/users/:email/:target/credits', async (req, res) => {
  try {
    res.status(201).send(await userDesk.giveCredits(getEmail(req), req?.params?.target, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /admin/users/:email/:target   { confirmEmail }
app.delete('/admin/users/:email/:target', async (req, res) => {
  try {
    res.send(await userDesk.deleteUser(getEmail(req), req?.params?.target, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});


// =====================================================================
//  LEARN&SHARE — ADMIN MANAGE SESSIONS PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> class : ABOVE run(), BELOW the sessions + credit desk classes
//    PART B -> routes: INSIDE run(), right AFTER the manage-users routes
//
//  Needs things you already have:
//    sessionsCollection, usersCollection, HttpError, getEmail, sendError, makeUuid,
//    SessionTime, SessionValidator, CreditAction, creditDesk, sessionService
//
//  WHAT THE ADMIN CAN DO
//    GET    /admin/sessions/:email                       list + stats (filters, search, sort, paging)
//    GET    /admin/sessions/:email/:sessionId            one session with its full history
//    PATCH  /admin/sessions/:email/:sessionId            EDIT: date, time, duration, mode, meeting info
//    PATCH  /admin/sessions/:email/:sessionId/:action    cancel | complete | reopen
//    DELETE /admin/sessions/:email/:sessionId            delete a session
//    POST   /admin/sessions/:email/bulk                  cancel / delete many  { action, ids, reason }
//    (":email" is the ADMIN's email.)
//
//  RULES
//    EDIT      only pending / accepted sessions. The new time must not be in the
//              past. For an accepted session both students must be free and a
//              meeting link or place is required. Both students are notified.
//    CANCEL    pending / accepted -> cancelled (reason is shown to both students).
//    COMPLETE  accepted -> completed. Credits move exactly like a normal
//              completion: learner -5, teacher +10 (undone if it fails).
//              The admin may complete a session before its start time.
//    REOPEN    rejected / cancelled -> pending (only for a future time, and the
//              learner must still have 5 available credits).
//    DELETE    pending / accepted / rejected / cancelled are deleted for good.
//              COMPLETED sessions are only ARCHIVED (hidden from this list),
//              because wallets, reviews and ratings are built from them.
//    Every change is written to statusHistory and both students get a
//    notification.
//
//  "NEEDS ATTENTION" = an accepted or pending session whose date is already
//  in the past (it was never completed / never answered).
//
//  NEW NOTIFICATION TYPES used here: "session_updated", "session_removed".
//  Add them to NotificationCenterService.TYPES if you want filter chips for them.
//
//  OOP / SOLID:
//    SessionAdminService : ONLY database work for this page (reuses sessionService
//                          for conflict checks and credit transfers)
//    Routes              : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASS  (above run())
// =====================================================================
class SessionAdminService {
  static STATUSES = ['pending', 'accepted', 'completed', 'rejected', 'cancelled'];
  static MAX_PAGE_SIZE = 30;
  static MAX_BULK = 50;

  // desk = CreditRequestAdminService (admin check + notify), engine = SessionService
  constructor(desk, engine) {
    this.desk = desk;
    this.engine = engine;
    this.users = desk.users;
    this.sessions = desk.sessions;
  }

  static text(value, max = 200) {
    return CreditAction.text(value, max);
  }

  // today's date in Bangladesh, "YYYY-MM-DD"
  static today() {
    return SessionTime.todayBD();
  }

  // Needs-attention filter (database form)
  static attentionFilter() {
    const today = SessionAdminService.today();
    return { $or: [{ status: 'accepted', date: { $lt: today } }, { status: 'pending', date: { $lt: today } }] };
  }

  // Needs-attention flags (same rule, in code)
  static flagsOf(s) {
    const past = String(s?.date ?? '') < SessionAdminService.today();
    if (s?.status === 'accepted' && past) return ['not_completed'];
    if (s?.status === 'pending' && past) return ['expired_request'];
    return [];
  }

  shape(s) {
    const start = SessionTime.toStart(s.date, s.startTime);
    return {
      id: s.id,
      topic: s.topic ?? '',
      objectives: s.objectives ?? '',
      date: s.date,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes ?? 60,
      mode: s.mode ?? 'Online',
      status: s.status,
      statusReason: s.statusReason ?? '',
      meeting: s.meeting ?? null,
      withinAvailability: s.withinAvailability ?? null,
      creditCost: s.creditCost ?? SessionValidator.CREDIT_COST,
      creditReward: s.creditReward ?? SessionValidator.CREDIT_REWARD,
      settled: Boolean(s.settled),
      teacher: { email: s.teacherEmail, name: s.teacherName ?? 'Student', gender: s.teacherGender ?? '' },
      learner: { email: s.learnerEmail, name: s.learnerName ?? 'Student', gender: s.learnerGender ?? '' },
      flags: SessionAdminService.flagsOf(s),
      startAt: Number.isNaN(start.getTime()) ? null : start.toISOString(),
      createdAt: s.createdAt ?? null,
      updatedAt: s.updatedAt ?? null,
    };
  }

  async find(sessionId) {
    const session = await this.sessions.findOne({ id: sessionId, archived: { $ne: true } });
    if (!session) throw new HttpError(404, 'Session not found.');
    return session;
  }

  // tells both students about a change
  async tellBoth(session, note) {
    for (const to of [session.teacherEmail, session.learnerEmail]) {
      await this.desk.notify(to, { ...note, sessionId: session.id });
    }
  }

  // ---------- list + stats ----------
  async list(adminEmail, query = {}) {
    await this.desk.requireAdmin(adminEmail);

    const status = SessionAdminService.STATUSES.includes(query?.status) ? query.status : '';
    const q = SessionAdminService.text(query?.q, 40);
    const sortKey = ['soonest', 'oldest'].includes(query?.sort) ? query.sort : 'newest';
    const limit = Math.min(Math.max(parseInt(query?.limit, 10) || 10, 1), SessionAdminService.MAX_PAGE_SIZE);
    const page = Math.min(Math.max(parseInt(query?.page, 10) || 1, 1), 100);

    const and = [{ archived: { $ne: true } }];
    if (status) and.push({ status });
    if (query?.attention === 'true') and.push(SessionAdminService.attentionFilter());
    if (q) {
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      and.push({ $or: [{ topic: rx }, { learnerName: rx }, { teacherName: rx }, { learnerEmail: rx }, { teacherEmail: rx }] });
    }
    const filter = { $and: and };

    const sortSpec = {
      newest: { createdAt: -1, _id: -1 },
      soonest: { date: 1, startTime: 1, _id: 1 },
      oldest: { createdAt: 1, _id: 1 },
    }[sortKey];

    const fetched = await this.sessions
      .find(filter)
      .sort(sortSpec)
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .toArray();

    return {
      items: fetched.slice(0, limit).map((s) => this.shape(s)),
      page,
      hasMore: fetched.length > limit,
      total: await this.sessions.countDocuments(filter),
      stats: await this.stats(),
    };
  }

  async stats() {
    const live = { archived: { $ne: true } };
    const count = (extra = {}) => this.sessions.countDocuments({ ...live, ...extra });
    const today = SessionAdminService.today();
    const weekEnd = new Date(Date.now() + 6 * 3600 * 1000 + 7 * 86400000).toISOString().slice(0, 10);

    return {
      total: await count(),
      pending: await count({ status: 'pending' }),
      accepted: await count({ status: 'accepted' }),
      completed: await count({ status: 'completed' }),
      cancelled: await count({ status: 'cancelled' }),
      rejected: await count({ status: 'rejected' }),
      attention: await count(SessionAdminService.attentionFilter()),
      upcomingWeek: await count({ status: 'accepted', date: { $gte: today, $lte: weekEnd } }),
    };
  }

  // ---------- one session in detail ----------
  async details(adminEmail, sessionId) {
    await this.desk.requireAdmin(adminEmail);
    const session = await this.find(sessionId);

    const people = await this.users
      .find({ email: { $in: [session.teacherEmail, session.learnerEmail] } }, { projection: { email: 1, credits: 1 } })
      .toArray();
    const balance = (email) => Number(people.find((p) => p.email === email)?.credits ?? 0);

    return {
      ...this.shape(session),
      teacherBalance: balance(session.teacherEmail),
      learnerBalance: balance(session.learnerEmail),
      requested: session.requested ?? null,
      history: (session.statusHistory ?? []).map((h) => ({ status: h.status, at: h.at, by: h.by, note: h.note ?? '' })),
    };
  }

  // ---------- edit (change / manipulate the session) ----------
  async edit(adminEmail, sessionId, body = {}) {
    const admin = await this.desk.requireAdmin(adminEmail);
    const session = await this.find(sessionId);
    if (!['pending', 'accepted'].includes(session.status)) {
      throw new HttpError(409, `A ${session.status} session cannot be edited.`);
    }

    const errors = [];
    const date = SessionValidator.text(body?.date) || session.date;
    const startTime = SessionValidator.text(body?.startTime) || session.startTime;
    const durationMinutes = Number(body?.durationMinutes ?? session.durationMinutes);
    const mode = SessionValidator.text(body?.mode) || session.mode;

    if (!SessionValidator.MODES.includes(mode)) errors.push('Mode must be Online or In-person.');
    SessionValidator.checkSchedule({ date, startTime, durationMinutes }, errors, 0);

    const link = SessionValidator.cleanLink(body?.meetingLink ?? session.meeting?.link, 'Meeting link', errors);
    const location = SessionValidator.text(body?.meetingLocation ?? session.meeting?.location);
    const note = SessionValidator.text(body?.meetingNote ?? session.meeting?.note);
    if (location.length > 120) errors.push('Meeting place can be at most 120 characters.');
    if (note.length > 200) errors.push('Meeting note can be at most 200 characters.');
    if (session.status === 'accepted' && !link && !location) errors.push('An accepted session needs a meeting link or a meeting place.');
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    const timeChanged = date !== session.date || startTime !== session.startTime || durationMinutes !== session.durationMinutes;
    const meetingChanged = link !== (session.meeting?.link ?? '') || location !== (session.meeting?.location ?? '') || note !== (session.meeting?.note ?? '');
    if (!timeChanged && mode === session.mode && !meetingChanged) throw new HttpError(400, 'Nothing was changed.');

    // both students must be free (only matters for accepted sessions)
    if (session.status === 'accepted' && timeChanged) {
      for (const who of [session.teacherEmail, session.learnerEmail]) {
        if (await this.engine.findConflict(who, date, startTime, durationMinutes, session.id)) {
          const name = who === session.teacherEmail ? session.teacherName : session.learnerName;
          throw new HttpError(409, `${name} already has another session at that time.`);
        }
      }
    }

    const now = new Date();
    const hasMeeting = Boolean(link || location || note);
    await this.sessions.updateOne(
      { id: sessionId, status: session.status },
      {
        $set: {
          date,
          startTime,
          durationMinutes,
          mode,
          meeting: hasMeeting ? { link, location, note } : null,
          updatedAt: now,
          lastEditedBy: admin.email,
        },
        $push: { statusHistory: { status: session.status, at: now, by: admin.email, note: 'Edited by admin' } },
      }
    );

    await this.tellBoth(session, {
      type: 'session_updated',
      title: 'Session updated',
      message: `An admin updated your "${session.topic}" session${timeChanged ? `: now ${date} at ${startTime}` : ''}${mode !== session.mode ? ` (${mode})` : ''}. Open it to see the details.`,
    });
    return this.shape(await this.sessions.findOne({ id: sessionId }));
  }

  // ---------- cancel / complete / reopen ----------
  async performAction(adminEmail, sessionId, actionName, body = {}) {
    const admin = await this.desk.requireAdmin(adminEmail);
    if (!['cancel', 'complete', 'reopen'].includes(actionName)) throw new HttpError(404, 'Unknown action.');
    const session = await this.find(sessionId);

    const reason = SessionAdminService.text(body?.reason ?? body?.note);
    if (reason.length > 200) throw new HttpError(400, 'Reason can be at most 200 characters.');

    const now = new Date();
    let status;
    let set;
    let afterSave = null;
    let note;

    if (actionName === 'cancel') {
      if (!['pending', 'accepted'].includes(session.status)) throw new HttpError(409, `This session is already ${session.status}.`);
      status = 'cancelled';
      set = { statusReason: reason, cancelledAt: now };
      note = {
        type: 'session_cancelled',
        title: 'Session cancelled',
        message: `An admin cancelled your "${session.topic}" session.${reason ? ` Reason: ${reason}` : ''}`,
      };
    } else if (actionName === 'complete') {
      if (session.status !== 'accepted') throw new HttpError(409, 'Only an accepted session can be completed.');
      status = 'completed';
      set = { completedAt: now, settled: true, statusReason: reason };
      afterSave = () => this.engine.transferCredits(session); // learner -cost, teacher +reward
      note = {
        type: 'session_completed',
        title: 'Session completed',
        message: `An admin marked your "${session.topic}" session as completed. The learner paid ${session.creditCost} credits and the teacher earned ${session.creditReward}.`,
      };
    } else {
      if (!['rejected', 'cancelled'].includes(session.status)) throw new HttpError(409, 'Only a declined or cancelled session can be reopened.');
      if (SessionTime.toStart(session.date, session.startTime).getTime() <= Date.now()) {
        throw new HttpError(400, 'The time of this session has passed, so it cannot be reopened. Ask the student to send a new request.');
      }
      const learner = await this.users.findOne({ email: session.learnerEmail });
      if (!learner) throw new HttpError(404, 'The learner account no longer exists.');
      const credits = await this.engine.creditSummary(learner);
      if (credits.available < SessionValidator.CREDIT_COST) {
        throw new HttpError(400, `${session.learnerName} has only ${Math.max(credits.available, 0)} available credits (5 are needed).`);
      }
      status = 'pending';
      set = { statusReason: '', cancelledAt: null };
      note = {
        type: 'session_requested',
        title: 'Session reopened',
        message: `An admin reopened the "${session.topic}" session. It is waiting for the teacher's reply again.`,
      };
    }

    // save only if nobody changed the status meanwhile
    const saved = await this.sessions.updateOne(
      { id: sessionId, status: session.status },
      {
        $set: { ...set, status, updatedAt: now },
        $push: { statusHistory: { status, at: now, by: admin.email, note: 'Changed by admin' } },
      }
    );
    if (!saved?.matchedCount) throw new HttpError(409, 'This session was just updated. Please refresh and try again.');

    if (afterSave) {
      try {
        await afterSave();
      } catch (error) {
        await this.sessions.updateOne(
          { id: sessionId },
          { $set: { status: session.status, settled: false, updatedAt: new Date() }, $pop: { statusHistory: 1 } }
        );
        throw error;
      }
    }

    await this.tellBoth(session, note);
    return this.shape(await this.sessions.findOne({ id: sessionId }));
  }

  // ---------- delete ----------
  async remove(adminEmail, sessionId) {
    const admin = await this.desk.requireAdmin(adminEmail);
    const session = await this.find(sessionId);

    if (session.status === 'completed') {
      // wallets, reviews and ratings are built from completed sessions: only hide it
      await this.sessions.updateOne({ id: sessionId }, { $set: { archived: true, archivedBy: admin.email, updatedAt: new Date() } });
      return { id: sessionId, archived: true };
    }

    await this.sessions.deleteOne({ id: sessionId });
    if (['pending', 'accepted'].includes(session.status)) {
      await this.tellBoth(session, {
        type: 'session_removed',
        title: 'Session removed',
        message: `An admin removed your "${session.topic}" session on ${session.date}.`,
      });
    }
    return { id: sessionId, archived: false };
  }

  // ---------- many at once ----------
  async bulk(adminEmail, body = {}) {
    await this.desk.requireAdmin(adminEmail);
    const action = body?.action;
    if (!['cancel', 'delete'].includes(action)) throw new HttpError(400, 'Action must be cancel or delete.');

    const ids = [...new Set(Array.isArray(body?.ids) ? body.ids.filter((id) => typeof id === 'string' && id) : [])];
    if (ids.length === 0) throw new HttpError(400, 'Choose at least one session.');
    if (ids.length > SessionAdminService.MAX_BULK) {
      throw new HttpError(400, `You can change at most ${SessionAdminService.MAX_BULK} sessions at once.`);
    }

    let done = 0;
    const failed = [];
    for (const id of ids) {
      try {
        if (action === 'delete') await this.remove(adminEmail, id);
        else await this.performAction(adminEmail, id, 'cancel', { reason: body?.reason });
        done += 1;
      } catch (error) {
        failed.push({ id, message: error?.message ?? 'Failed' });
      }
    }
    return { done, failed };
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), after the manage-users routes)
// =====================================================================
const sessionDesk = new SessionAdminService(creditDesk, sessionService);

// GET /admin/sessions/:email?status=pending&q=react&sort=newest&page=1&attention=true
app.get('/admin/sessions/:email', async (req, res) => {
  try {
    res.send(await sessionDesk.list(getEmail(req), req?.query));
  } catch (error) {
    sendError(res, error);
  }
});

// POST /admin/sessions/:email/bulk   { action: "cancel" | "delete", ids, reason }
app.post('/admin/sessions/:email/bulk', async (req, res) => {
  try {
    res.send(await sessionDesk.bulk(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// GET /admin/sessions/:email/:sessionId
app.get('/admin/sessions/:email/:sessionId', async (req, res) => {
  try {
    res.send(await sessionDesk.details(getEmail(req), req?.params?.sessionId));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /admin/sessions/:email/:sessionId   { date, startTime, durationMinutes, mode, meetingLink, meetingLocation, meetingNote }
app.patch('/admin/sessions/:email/:sessionId', async (req, res) => {
  try {
    res.send(await sessionDesk.edit(getEmail(req), req?.params?.sessionId, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// PATCH /admin/sessions/:email/:sessionId/:action   (cancel | complete | reopen)  { reason }
app.patch('/admin/sessions/:email/:sessionId/:action', async (req, res) => {
  try {
    res.send(await sessionDesk.performAction(getEmail(req), req?.params?.sessionId, req?.params?.action, req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /admin/sessions/:email/:sessionId
app.delete('/admin/sessions/:email/:sessionId', async (req, res) => {
  try {
    res.send(await sessionDesk.remove(getEmail(req), req?.params?.sessionId));
  } catch (error) {
    sendError(res, error);
  }
});


// =====================================================================
//  LEARN&SHARE — ADMIN OVERVIEW PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> class : ABOVE run(), BELOW the OverviewService class from
//                      overview.backend.js (it EXTENDS that class, so it
//                      must be written after it)
//    PART B -> route : INSIDE run(), right AFTER your overview routes
//
//  Needs things you already have:
//    OverviewService (overview.backend.js), usersCollection, sessionsCollection,
//    reviewsCollection, creditRequestsCollection, HttpError, getEmail, sendError
//  Optional: SkillCategorizer (explore.backend.js) - used for the skill
//    category chart. Without it every skill is counted as "Other".
//
//  ONE route:  GET /admin/overview/:email   (":email" = the ADMIN's email)
//  Nothing new is saved. Everything is worked out from your collections.
//
//  WHAT THE ADMIN PAGE GETS
//    kpis       students, sessions, rating, credits
//    attention  things that need the admin (credit requests waiting,
//               sessions waiting to be completed, old requests, low ratings...)
//    charts     months (new students / completed sessions / requested),
//               weeks (credits granted vs earned by teaching),
//               pipeline (sessions by status), heatmap (when students meet),
//               categories + skillMarket + skillGaps (supply and demand)
//    rating     platform average, 1-5 distribution, latest reviews
//    upcoming   the next accepted sessions on the whole platform
//    leaders    top teachers and top learners
//    activity   latest happenings (joined, completed, credits, reviews)
//    admin      the admin's own name and skills ("my skills")
//
//  SECURITY NOTE: the route first checks that the email belongs to a user
//  with role "admin" (otherwise HTTP 403, and your useAxiosSecure sends the
//  person to /forbidden). Because you chose not to use login tokens, the
//  server trusts that email. Before a real launch, add a token check in
//  front of the /admin routes.
//
//  OOP / SOLID used here:
//    - AdminOverviewService EXTENDS OverviewService (inheritance): it
//      re-uses the date helpers (bdDay, weekBuckets, monthBuckets, ...)
//      and adds the platform-wide sums.
//    - Route: ONLY receives the request and sends the answer.
// =====================================================================


// =====================================================================
//  PART A — CLASS  (above run(), below OverviewService)
// =====================================================================
class AdminOverviewService extends OverviewService {
  static BANDS = ['Morning', 'Afternoon', 'Evening', 'Night']; // 5-12, 12-17, 17-21, 21-5
  static STALE_DAYS = 3;

  constructor(usersCollection, sessionsCollection, reviewsCollection, creditRequestsCollection) {
    super(usersCollection, sessionsCollection, reviewsCollection); // sets this.users / this.sessions / this.reviews
    this.creditRequests = creditRequestsCollection;
  }

  // Only real admins may see this page
  async requireAdmin(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const admin = await this.users.findOne({ email, role: 'admin' });
    if (!admin) throw new HttpError(403, 'Only admins can open the admin overview.');
    return admin;
  }

  // "18:30" -> 2 (which part of the day: 0 morning, 1 afternoon, 2 evening, 3 night)
  static bandOf(time) {
    const hour = Number(String(time ?? '').split(':')[0]);
    if (hour >= 5 && hour < 12) return 0;
    if (hour >= 12 && hour < 17) return 1;
    if (hour >= 17 && hour < 21) return 2;
    return 3;
  }

  static categoryOf(name) {
    return typeof SkillCategorizer !== 'undefined' ? SkillCategorizer.categoryOf(name) : 'Other';
  }

  // ---------- the main answer ----------
  async getAdminOverview(email) {
    const admin = await this.requireAdmin(email);

    const [students, sessions, reviews, requests] = await Promise.all([
      this.users.find({ role: 'user' }).limit(5000).toArray(),
      this.sessions.find({}).limit(5000).toArray(),
      this.reviews.find({}).limit(5000).toArray(),
      this.creditRequests.find({}).limit(3000).toArray(),
    ]);

    const now = Date.now();
    const bd = OverviewService.bdDay;
    const today = bd(now);
    const weekAgo = bd(now - 7 * 86400000);
    const monthAgo = bd(now - 30 * 86400000);
    const monthNow = today.slice(0, 7);
    const joinedDay = (u) => bd(u.created_at ?? u.createdAt);
    const doneDay = (s) => bd(s.completedAt ?? s.updatedAt ?? s.createdAt);
    const startMs = (s) => OverviewService.startOf(s).getTime();
    const sum = (list, pick) => list.reduce((t, x) => t + Number(pick(x) ?? 0), 0);

    // ---------- sessions ----------
    const by = (status) => sessions.filter((s) => s.status === status);
    const completed = by('completed');
    const accepted = by('accepted');
    const pending = by('pending');
    const upcomingAll = accepted.filter((s) => startMs(s) > now).sort((a, b) => startMs(a) - startMs(b));
    const awaitingCompletion = accepted.filter((s) => startMs(s) <= now);
    const stalePending = pending.filter((s) => now - new Date(s.createdAt).getTime() > AdminOverviewService.STALE_DAYS * 86400000);
    const activeEmails = new Set();
    sessions
      .filter((s) => ['accepted', 'completed'].includes(s.status) && String(s.date) >= monthAgo)
      .forEach((s) => {
        activeEmails.add(s.learnerEmail);
        activeEmails.add(s.teacherEmail);
      });

    // ---------- credit requests ----------
    const granted = (r) => r.grantedAmount ?? r.amount;
    const approved = requests.filter((r) => r.status === 'approved');
    const pendingRequests = requests.filter((r) => r.status === 'pending' && !r.archived);
    const oldestPending = pendingRequests.map((r) => new Date(r.createdAt).getTime()).sort((a, b) => a - b)[0];
    const oldestDays = oldestPending ? Math.floor((now - oldestPending) / 86400000) : 0;

    // ---------- ratings ----------
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    reviews.forEach((r) => {
      if (distribution[r.rating] !== undefined) distribution[r.rating] += 1;
    });
    const average = reviews.length > 0 ? Math.round((sum(reviews, (r) => r.rating) / reviews.length) * 10) / 10 : 0;
    const lowRecent = reviews.filter((r) => r.rating <= 2 && bd(r.createdAt) >= monthAgo);

    // ---------- charts: months and weeks ----------
    const months = OverviewService.monthBuckets(OverviewService.MONTHS).map((m) => ({ ...m, newStudents: 0, completed: 0, requested: 0 }));
    students.forEach((u) => {
      const slot = months.find((m) => m.key === (joinedDay(u) ?? '').slice(0, 7));
      if (slot) slot.newStudents += 1;
    });
    completed.forEach((s) => {
      const slot = months.find((m) => m.key === (doneDay(s) ?? '').slice(0, 7));
      if (slot) slot.completed += 1;
    });
    sessions.forEach((s) => {
      const slot = months.find((m) => m.key === (bd(s.createdAt) ?? '').slice(0, 7));
      if (slot) slot.requested += 1;
    });

    const weeks = OverviewService.weekBuckets(OverviewService.WEEKS).map((w) => ({ ...w, granted: 0, exchanged: 0 }));
    approved.forEach((r) => {
      const day = bd(r.respondedAt ?? r.createdAt);
      const slot = weeks.find((w) => day >= w.start && day <= w.end);
      if (slot) slot.granted += Number(granted(r) ?? 0);
    });
    completed.forEach((s) => {
      const day = doneDay(s);
      const slot = weeks.find((w) => day >= w.start && day <= w.end);
      if (slot) slot.exchanged += Number(s.creditReward ?? OverviewService.REWARD);
    });

    // ---------- heatmap: weekday x part of the day ----------
    const grid = OverviewService.WEEK_DAYS.map(() => AdminOverviewService.BANDS.map(() => 0));
    [...completed, ...accepted].forEach((s) => {
      const row = OverviewService.WEEK_DAYS.indexOf(OverviewService.dayKey(s.date));
      if (row >= 0) grid[row][AdminOverviewService.bandOf(s.startTime)] += 1;
    });

    // ---------- skills: supply (teach) and demand (learn) ----------
    const market = new Map();
    const marketRow = (name) => {
      const key = name.toLowerCase();
      if (!market.has(key)) market.set(key, { name, teachers: 0, learners: 0 });
      return market.get(key);
    };
    const categories = new Map();
    const categoryRow = (name) => {
      if (!categories.has(name)) categories.set(name, { name, teach: 0, learn: 0 });
      return categories.get(name);
    };
    students.forEach((u) => {
      OverviewService.names(u.skillsToTeach).forEach((n) => {
        marketRow(n).teachers += 1;
        categoryRow(AdminOverviewService.categoryOf(n)).teach += 1;
      });
      OverviewService.names(u.skillsToLearn).forEach((n) => {
        marketRow(n).learners += 1;
        categoryRow(AdminOverviewService.categoryOf(n)).learn += 1;
      });
    });
    const marketList = [...market.values()];

    // ---------- leaderboards ----------
    const ratingOf = (emailAddress) => {
      const mine = reviews.filter((r) => r.revieweeEmail === emailAddress);
      return { average: mine.length ? Math.round((sum(mine, (r) => r.rating) / mine.length) * 10) / 10 : 0, count: mine.length };
    };
    const tally = (list, emailKey, nameKey, genderKey) => {
      const map = new Map();
      list.forEach((s) => {
        const row = map.get(s[emailKey]) ?? { email: s[emailKey], name: s[nameKey] ?? 'Student', gender: s[genderKey] ?? '', count: 0 };
        row.count += 1;
        map.set(s[emailKey], row);
      });
      return [...map.values()];
    };
    const teachers = tally(completed, 'teacherEmail', 'teacherName', 'teacherGender')
      .map((t) => ({ name: t.name, gender: t.gender, taught: t.count, rating: ratingOf(t.email) }))
      .sort((a, b) => b.taught - a.taught || b.rating.average - a.rating.average)
      .slice(0, 5);
    const learners = tally(completed, 'learnerEmail', 'learnerName', 'learnerGender')
      .map((t) => ({ name: t.name, gender: t.gender, learned: t.count }))
      .sort((a, b) => b.learned - a.learned)
      .slice(0, 5);

    // ---------- upcoming sessions (whole platform) ----------
    const upcoming = upcomingAll.slice(0, 6).map((s) => ({
      id: s.id,
      topic: s.topic,
      date: s.date,
      startTime: s.startTime,
      durationMinutes: s.durationMinutes,
      mode: s.mode,
      teacherName: s.teacherName,
      teacherGender: s.teacherGender ?? '',
      learnerName: s.learnerName,
      learnerGender: s.learnerGender ?? '',
      hasMeeting: Boolean(s.meeting?.link || s.meeting?.location),
    }));

    // ---------- latest activity ----------
    const activity = [
      ...students.map((u) => ({ type: 'student_joined', title: `${u.name ?? 'A student'} joined`, text: u.university ? `from ${u.university}` : 'New student', at: u.created_at ?? u.createdAt })),
      ...completed.map((s) => ({ type: 'session_completed', title: `${s.teacherName} taught “${s.topic}”`, text: `to ${s.learnerName}`, at: s.completedAt ?? s.updatedAt })),
      ...requests.filter((r) => r.respondedAt && r.status !== 'pending').map((r) => ({ type: 'credit_decision', title: `${r.status === 'approved' ? 'Credits approved' : 'Credits declined'} for ${r.name ?? 'a student'}`, text: r.status === 'approved' ? `+${granted(r)} credits` : `${r.amount} credits asked`, at: r.respondedAt })),
      ...reviews.map((r) => ({ type: 'review', title: `${r.reviewerName ?? 'A student'} rated ${r.revieweeName ?? 'a student'}`, text: `${r.rating} ${r.rating === 1 ? 'star' : 'stars'}${r.topic ? ` · ${r.topic}` : ''}`, at: r.createdAt })),
    ]
      .filter((a) => a.at && !Number.isNaN(new Date(a.at).getTime()))
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 10);

    // ---------- things that need the admin ----------
    const suspended = students.filter((u) => u.status === 'suspended').length;
    const attention = [
      { key: 'credit_requests', label: 'Credit requests waiting', hint: oldestDays > 0 ? `The oldest has waited ${oldestDays} ${oldestDays === 1 ? 'day' : 'days'}` : 'Waiting for a decision', count: pendingRequests.length, level: oldestDays >= AdminOverviewService.STALE_DAYS ? 'high' : 'medium', path: '/dashboard/creditRequests' },
      { key: 'awaiting_completion', label: 'Sessions not marked completed', hint: 'The time has passed but they are still "accepted"', count: awaitingCompletion.length, level: 'medium', path: '/dashboard/manageSessions' },
      { key: 'stale_requests', label: 'Session requests with no reply', hint: `Waiting more than ${AdminOverviewService.STALE_DAYS} days`, count: stalePending.length, level: 'medium', path: '/dashboard/manageSessions' },
      { key: 'low_ratings', label: 'Low ratings this month', hint: '1 or 2 star reviews to look at', count: lowRecent.length, level: 'high', path: '/dashboard/manageUsers' },
      { key: 'suspended', label: 'Suspended students', hint: 'Accounts currently blocked', count: suspended, level: 'info', path: '/dashboard/manageUsers' },
    ].filter((item) => item.count > 0);

    return {
      admin: {
        name: admin?.name ?? 'Admin',
        gender: admin?.gender ?? '',
        skills: { teach: OverviewService.names(admin?.skillsToTeach).slice(0, 12), learn: OverviewService.names(admin?.skillsToLearn).slice(0, 12) },
      },
      kpis: {
        students: { total: students.length, suspended, newThisWeek: students.filter((u) => (joinedDay(u) ?? '') > weekAgo).length, newThisMonth: students.filter((u) => (joinedDay(u) ?? '').startsWith(monthNow)).length, active30: [...activeEmails].filter((e) => students.some((u) => u.email === e)).length },
        sessions: { total: sessions.length, upcoming: upcomingAll.length, today: accepted.filter((s) => s.date === today).length, completed: completed.length, completedThisMonth: completed.filter((s) => (doneDay(s) ?? '').startsWith(monthNow)).length, pending: pending.length, awaitingCompletion: awaitingCompletion.length },
        rating: { average, count: reviews.length },
        credits: {
          circulating: sum(students, (u) => u.credits),
          grantedTotal: sum(approved, granted),
          grantedThisMonth: sum(approved.filter((r) => (bd(r.respondedAt ?? r.createdAt) ?? '').startsWith(monthNow)), granted),
          pendingRequests: pendingRequests.length,
          pendingCredits: sum(pendingRequests, (r) => r.amount),
        },
      },
      attention,
      charts: {
        months,
        weeks,
        pipeline: { pending: pending.length, accepted: accepted.length, completed: completed.length, rejected: by('rejected').length, cancelled: by('cancelled').length },
        heatmap: { days: OverviewService.WEEK_DAYS, bands: AdminOverviewService.BANDS, cells: grid },
        categories: [...categories.values()].sort((a, b) => b.teach + b.learn - (a.teach + a.learn)),
        skillMarket: [...marketList].sort((a, b) => b.teachers + b.learners - (a.teachers + a.learners)).slice(0, 8),
        skillGaps: marketList.filter((m) => m.learners > m.teachers).sort((a, b) => b.learners - b.teachers - (a.learners - a.teachers)).slice(0, 5),
      },
      rating: {
        average,
        count: reviews.length,
        distribution,
        recent: [...reviews]
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
          .slice(0, 5)
          .map((r) => ({ id: r.id, rating: r.rating, comment: r.comment ?? '', topic: r.topic ?? '', reviewerName: r.reviewerName ?? 'Student', reviewerGender: r.reviewerGender ?? '', revieweeName: r.revieweeName ?? 'Student', createdAt: r.createdAt, low: r.rating <= 2 })),
      },
      upcoming,
      leaders: { teachers, learners },
      activity,
      today,
    };
  }
}


// =====================================================================
//  PART B — ROUTE  (inside run(), right after your overview routes)
// =====================================================================
const adminOverviewService = new AdminOverviewService(usersCollection, sessionsCollection, reviewsCollection, creditRequestsCollection);

// GET /admin/overview/:email  -> everything for the Admin Overview page
app.get('/admin/overview/:email', async (req, res) => {
  try {
    res.send(await adminOverviewService.getAdminOverview(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

    // =================================================================
    //  SERVER START
    // =================================================================
    await client.db('admin').command({ ping: 1 });
    console.log('You successfully connected to MongoDB!');

    app.get('/', (req, res) => {
      res.send('Skill Server is running');
    });

    app.listen(port, () => {
      console.log(`Server is listening on port ${port}`);
    });
  } catch (err) {
    console.error('MongoDB connection failed:', err);
  } finally {
    // await client.close();
  }
}

run().catch(console.dir);