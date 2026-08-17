const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const express = require('express');
const dotenv = require("dotenv");
const cors = require('cors');

const { createRemoteJWKSet, jwtVerify } = require('jose-cjs');

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json()); // Parses incoming JSON requests

const port = process.env.PORT || 8080;

const uri = process.env.MONGODB_URI;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

const JWKS = createRemoteJWKSet(
  new URL(`${process.env.CLIENT_URL}/api/auth/jwks`)
)

const verifyToken = async (req, res, next) => {
  const authHeader = req?.headers?.authorization;
  if (!authHeader) {
    return res.status(401).json({ message: "unauthorized access" });
  }
  const token = authHeader?.split(" ")[1];
  if (!token) {
    return res.status(401).json({ message: "unauthorized access" });
  }
  try {
    const { payload } = await jwtVerify(token, JWKS);
    
    
    console.log("Decoded JWT Payload:", payload);

    req.user = payload; 
    
    next();
  } catch (error) {
    console.error("JWT Verification Error:", error);
    return res.status(401).json({ message: "forbidden access" });
  }
};

async function run() {
  try {
    
    await client.connect();
    
    await client.db("admin").command({ ping: 1 });

    const db = client.db("studynook");
    const roomsCollection = db.collection("rooms");
    const enrollmentCollection = db.collection("enrollments");
    const roomBookingCollection = db.collection("roomBooking");
    

    app.post('/rooms', verifyToken, async (req, res) => {
      try {
        const roomData = req.body;

       
        const newRoom = {
          ...roomData,
          ownerEmail: req.user.email, 
          createdAt: new Date(),
        };

        console.log('Inserting Room:', newRoom);

        const result = await roomsCollection.insertOne(newRoom);
        res.status(201).json(result);
      } catch (error) {
        console.error('Error inserting room:', error);
        res.status(500).json({ message: 'Internal server error' });
      }
    });

    // UPDATE Room
    app.patch('/rooms/:id', verifyToken, async (req, res) => {
      try {
        const { id } = req.params;
        const updatedData = req.body;

        const filter = { _id: new ObjectId(id) };
        const room = await roomsCollection.findOne(filter);

        if (!room) {
          return res.status(404).json({ message: "Room not found" });
        }

        if (room.ownerEmail && room.ownerEmail !== req.user.email) {
          return res.status(403).json({ message: "Forbidden: You do not own this room" });
        }

        const updateDoc = {
          $set: {
            ...updatedData,
            updatedAt: new Date(),
          },
        };

        const result = await roomsCollection.updateOne(filter, updateDoc);
        res.json(result);
      } catch (error) {
        console.error("Error updating room:", error);
        res.status(500).json({ message: "Failed to update room" });
      }
    });

   
    app.delete('/rooms/:id', verifyToken, async (req, res) => {
      try {
        const { id } = req.params;
        const query = { _id: new ObjectId(id) };

        const room = await roomsCollection.findOne(query);

        if (!room) {
          return res.status(404).json({ message: "Room not found" });
        }

      
        if (room.ownerEmail !== req.user.email) {
          return res.status(403).json({ message: "Forbidden: You do not own this room" });
        }

        const result = await roomsCollection.deleteOne(query);
        res.json(result);
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to delete room" });
      }
    });
    
    app.get("/rooms", async (req, res) => { 
        try {
                const { search } = req.query; 
                let cursor;

                if (search) {
                  cursor = roomsCollection.find({roomName:{
                    $regex: search,
                    $options: "i",
                  }})
                     
                }
                else{
                  cursor = roomsCollection.find();
                }

                const result = await cursor.toArray();
                res.json(result);

                
            } catch (error) {
                console.error("Error fetching rooms:", error);
                res.status(500).send({ error: "Failed to fetch rooms" });
            };
    })

    app.get('/featured', async (req, res) => {
      const results = await roomsCollection.find().limit(2).toArray();
      res.json(results);
    })

    app.get('/rooms/:id', verifyToken, async (req, res) => {
      try {
        const { id } = req.params;
        const query = { _id: new ObjectId(id) };
        const result = await roomsCollection.findOne(query);
        res.json(result);
      } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to fetch room" });
      }
    });

    app.get("/enrollment/:id",verifyToken,async(req,res)=>{
      const {id} = req.params;
      const result = await enrollmentCollection.find({id:id}).toArray();
      res.json(result);

    })

    app.delete("/enrollment/:id",verifyToken, async(req,res)=>{
      const {id} = req.params
      const result = await enrollmentCollection.deleteOne ({_id : new ObjectId(id)})
      res.json(result)
    })

    app.patch('/enrollment/:id', verifyToken, async(req,res)=>{
      const {id} = req.params;
      const enrollmentData = req.body;

      const rooms = await roomsCollection.findOne({_id: new ObjectId(id)})

      if(!rooms){
        return res.status(404).json({ message : "course not found"});
      }

      await roomsCollection.updateOne({_id : new ObjectId(id)},{
        $inc: {enrollCount: 1},
        $set:{
          lastEnrollment: new Date(),
        },
      });
      const result = await enrollmentCollection.insertOne({
        ...enrollmentData,
        enrollmentAt : new Date(),
      });

      res.json(result);
    })

    app.post("/roomBooking", verifyToken, async (req, res) => {
      try {
        const roomBookingData = req.body;
        const result = await roomBookingCollection.insertOne(roomBookingData);
        res.json(result);
      } catch (error) {
        console.error("Error creating room booking:", error);
        res.status(500).json({ message: "Failed to create booking" });
      }
    });

    app.get('/', (req, res) => {
      res.send('this is form server!');
    });

    app.listen(port, () => {
      console.log(`Example app listening on port ${port}`);
    });

    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    // await client.close();
  }
}
run().catch(console.dir);