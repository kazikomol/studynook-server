const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const express = require('express');
const dotenv = require("dotenv");
const cors = require('cors');
dotenv.config();
const app = express();
app.use(cors());


const port = process.env.PORT || 8080;



const uri = "mongodb+srv://studynook:e8hHnO51hDVE3Arq@cluster0.pe8ns7v.mongodb.net/?appName=Cluster0";

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
    
    await client.connect();
    
    await client.db("admin").command({ ping: 1 });

    const db = client.db("studynook");
    const roomsCollection = db.collection("rooms");
    
    
    app.get("/rooms", async (req, res) => { 
      const results = await roomsCollection.find().toArray();
      res.json(results);

       })

       app.get('/featured',async(req,res) =>{
      const results = await roomsCollection.find().limit(2).toArray();
      res.json(results);


       })

        app.get("/rooms/:id", async (req, res) => {
           const {id} = req.params
       
           const result = await roomsCollection.findOne({_id: new ObjectId(id)})
       
           res.json(result)
       })





    console.log("Pinged your deployment. You successfully connected to MongoDB!");
  } finally {
    
    // await client.close();
  }
}
run().catch(console.dir);











app.get('/', (req, res) => {
  res.send('this is form server!');
});

app.listen(port, () => {
  console.log(`Example app listening on port ${port}`);
});